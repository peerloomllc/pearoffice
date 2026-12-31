// Stop backing up to a seeder (proposals/2026-10-04-stop-backing-up.md).

const test = require('node:test')
const assert = require('node:assert/strict')
const b4a = require('b4a')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { createSeeder } = require('../src/seeder/seeder')
const m = require('../src/worklet/membership')
const { tmpDir, cleanup, waitFor, call } = require('./helpers')

const hex = (buf) => b4a.toString(buf, 'hex')
const DAY = 24 * 3600 * 1000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('stop backing up to a seeder', async (t) => {
  const testnet = await createTestnet(3)
  const mkSwarm = ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap })
  const engines = []
  async function device (name) {
    const e = createSheetEngine({ corestore: new Corestore(tmpDir()), createSwarm: mkSwarm })
    engines.push(e)
    await e.init({})
    await call(e, 'app:setName', { name })
    return e
  }
  const seeder = await createSeeder({ dataDir: tmpDir(), bootstrap: testnet.bootstrap })
  t.after(async () => {
    for (const e of engines) { try { await e.close() } catch {} }
    try { await seeder.close() } catch {}
    await testnet.destroy()
    cleanup()
  })

  const owner = await device('Owner')
  const editor = await device('Editor')
  const seederKey = hex(seeder.seederKey)
  await call(owner, 'seeder:pair', { link: seeder.openPairing().link })

  const { sheetId } = await call(owner, 'sheet:create', { title: 'Trip' })
  await call(owner, 'sheet:setCell', { sheetId, row: 1, col: 1, input: 'tent' })
  const { link } = await call(owner, 'sheet:invite', { sheetId, role: 'editor' })
  await call(editor, 'sheet:join', { link })
  await waitFor('editor in', async () => editor.bases.get(sheetId)?.writable)
  const bootstrap = hex(owner.bases.get(sheetId).key)
  await waitFor('seeder holds it', async () => seeder.allowedSheets().includes(bootstrap))
  const listed = async (e) => (await call(e, 'seeder:sheet', { sheetId })).listed.map((x) => x.seederKey)
  await waitFor('both see the listing', async () => (await listed(owner)).length === 1 && (await listed(editor)).length === 1)
  // Paired only now: an editor paired while joining can list the seeder at
  // the same moment as the owner, and either listing may win.
  await call(editor, 'seeder:pair', { link: seeder.openPairing().link })

  await t.test('only the owner or whoever listed a seeder can take it off', async () => {
    const view = await call(editor, 'seeder:sheet', { sheetId })
    assert.deepEqual(view.listed.map((x) => [x.seederKey, x.canStop]), [[seederKey, false]])
    await assert.rejects(call(editor, 'seeder:removeFromSheet', { sheetId, seederKey }), /Only the owner or whoever added/)
    await editor.append(sheetId, m.seederOffOp({ sheetId, identity: editor.identity, seederKey }))
    await sleep(800)
    assert.deepEqual(await listed(owner), [seederKey], 'a forged seeder-off is skipped')
  })

  await t.test('taking a seeder off stops backups and drops the copy after a week', async () => {
    const core = seeder.peer.store.get({ key: owner.bases.get(sheetId).local.key })
    await core.ready()
    await call(owner, 'seeder:removeFromSheet', { sheetId, seederKey })
    await waitFor('off on both devices', async () => !(await listed(owner)).length && !(await listed(editor)).length)
    await waitFor('drop scheduled', async () => (await seeder.drops()).some((d) => d.sheet === bootstrap))
    const { due } = (await seeder.drops()).find((d) => d.sheet === bootstrap)
    assert.ok(due > Date.now() + 6 * DAY && due < Date.now() + 8 * DAY)

    // New edits no longer reach the seeder, once both devices have noticed
    // (each checks every 5 s; run the check now).
    await owner.seeding.sweep()
    await editor.seeding.sweep()
    await sleep(1000)
    const before = core.length
    for (let i = 2; i < 6; i++) await call(owner, 'sheet:setCell', { sheetId, row: i, col: 1, input: 'x' + i })
    await sleep(2000)
    assert.equal(core.length, before, 'the seeder got nothing new')
    await core.close()

    // The editor is paired with the same seeder but does not list it again.
    await editor.seeding.sweep()
    await sleep(500)
    assert.deepEqual(await listed(editor), [])
  })

  await t.test('listing it again within the week cancels the drop', async () => {
    const view = await call(owner, 'seeder:sheet', { sheetId })
    assert.deepEqual(view.available, [seederKey])
    await call(owner, 'seeder:addToSheet', { sheetId, seederKey })
    await waitFor('drop cancelled', async () => !(await seeder.drops()).some((d) => d.sheet === bootstrap))
    assert.equal(await seeder.runDrops(Date.now() + 8 * DAY), 0)
    assert.ok(seeder.allowedSheets().includes(bootstrap))
  })

  await t.test('a request goes over the open backup connection, quickly, and leaves it up', async () => {
    const fromOwner = () => [...seeder.peer.swarm.connections].find((x) => b4a.equals(x.remotePublicKey, owner.swarm.keyPair.publicKey))
    await waitFor('backup connection up', async () => !!fromOwner())
    const conn = fromOwner()
    const t0 = Date.now()
    const keep = await owner.seeding.requestKeep({ bootstrap, seederKeys: [seederKey] })
    assert.equal(keep[0].error, undefined)
    assert.ok(Date.now() - t0 < 3000, 'answered in ' + (Date.now() - t0) + ' ms')
    await sleep(500)
    // Compare as a boolean: a failing assert.equal on two connections makes
    // the test reporter print both, swarm and stores included, which ran the
    // machine out of memory.
    assert.ok(fromOwner() === conn, 'the backup connection was not replaced')
  })

  await t.test('stop using a seeder takes it off your own listings and leaves the others', async () => {
    const { sheetId: own } = await call(editor, 'sheet:create', { title: 'Editor notes' })
    await call(editor, 'sheet:setCell', { sheetId: own, row: 1, col: 1, input: 'n' })
    const ownBootstrap = hex(editor.bases.get(own).key)
    await waitFor('seeder holds the editor sheet', async () => seeder.allowedSheets().includes(ownBootstrap))
    const preview = await call(editor, 'seeder:stopPreview', { seederKey })
    assert.deepEqual([preview.stop.map((x) => x.sheetId), preview.keep.map((x) => x.sheetId)], [[own], [sheetId]])
    const r = await call(editor, 'seeder:stopUsing', { seederKey })
    assert.deepEqual([r.stopped, r.keptByOthers, r.kept.map((x) => x.sheetId)], [1, 1, [sheetId]])
    assert.ok(r.kept[0].addedByName !== undefined)
    assert.deepEqual(await call(editor, 'seeder:list'), [])
    // The drop requests go in the background.
    await editor.seeding.settled()
    assert.ok((await seeder.drops()).some((d) => d.sheet === ownBootstrap), 'the editor sheet will be dropped')
    assert.ok(!(await seeder.drops()).some((d) => d.sheet === bootstrap), 'the shared one stays')
    assert.deepEqual(await listed(owner), [seederKey])
    // Pairing again puts it back on the file the editor took it off, and
    // leaves the owner's file as it was.
    await call(editor, 'seeder:pair', { link: seeder.openPairing().link })
    await waitFor('back on the editor file', async () => !!(await editor.bases.get(own).view.get('seeder/' + seederKey)))
    assert.equal((await call(editor, 'seeder:list'))[0].seederKey, seederKey)
  })

  await t.test('used again after the drop, it backs the file up again', async () => {
    const own = (await call(editor, 'sheet:list')).find((x) => x.title === 'Editor notes').sheetId
    const base = editor.bases.get(own)
    const cores = () => [base.local, ...base.views()].filter((c) => c.length)
    const held = async () => {
      for (const c of cores()) {
        if (!(await seeder.peer.db.getCoreRecord(c.key))) return false
        const s = seeder.peer.store.get({ key: c.key })
        await s.ready()
        const ok = s.contiguousLength >= (c === base.local ? c.length : c.signedLength)
        await s.close()
        if (!ok) return false
      }
      return true
    }
    await waitFor('backed up', held)
    await call(editor, 'seeder:stopUsing', { seederKey })
    await editor.seeding.settled()
    assert.equal(await seeder.runDrops(Date.now() + 8 * DAY), 1)
    for (const c of cores()) assert.equal(await seeder.peer.db.getCoreRecord(c.key), null)
    await call(editor, 'seeder:pair', { link: seeder.openPairing().link })
    await waitFor('backed up again', held)
  })

  await t.test('forgetting a device drops only the sheets nobody else paired registered', async () => {
    const { sheetId: solo } = await call(owner, 'sheet:create', { title: 'Solo' })
    await call(owner, 'sheet:setCell', { sheetId: solo, row: 1, col: 1, input: 's' })
    const soloBootstrap = hex(owner.bases.get(solo).key)
    await waitFor('seeder holds solo', async () => seeder.allowedSheets().includes(soloBootstrap))
    const devices = await seeder.devices()
    assert.equal(devices.length, 2)
    const ownerDevice = hex(owner.swarm.keyPair.publicKey)
    const r = await seeder.forgetDevice(ownerDevice)
    assert.equal(r.forgotten, true)
    const drops = (await seeder.drops()).map((d) => d.sheet)
    assert.ok(drops.includes(soloBootstrap), 'solo is dropped')
    assert.ok(!drops.includes(bootstrap), 'the shared sheet stays: the editor device still registers it')
    assert.equal((await seeder.devices()).length, 1)
    const keep = await owner.seeding.requestKeep({ bootstrap: soloBootstrap, seederKeys: [seederKey] })
    assert.match(keep[0].error, /Only paired devices/)
  })
})
