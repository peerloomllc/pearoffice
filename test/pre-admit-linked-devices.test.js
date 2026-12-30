// Linked devices are pre-admitted as writers when a file is made
// (proposals/2026-12-11-pre-admit-linked-devices.md). A file created on a
// laptop while a linked phone is off is immediately editable on the phone
// once it reaches the phone through a seeder, without the laptop ever
// coming back online.

const test = require('node:test')
const assert = require('node:assert/strict')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const b4a = require('b4a')
const { createSheetEngine } = require('../src/worklet/engine')
const { createSeeder } = require('../src/seeder/seeder')
const { deriveKeys, open, clean, merge, devices: devicesOf, MAX_DEVICES } = require('../src/worklet/keyring')
const { deriveWriterKeyPair, derivedWriterKey } = require('../src/worklet/membership')
const { tmpDir, cleanup, waitFor, call, linkDevice, grid } = require('./helpers')

const hex = (buf) => b4a.toString(buf, 'hex')
const listed = async (e) => (await call(e, 'file:list')).map((f) => f.sheetId)

test('deriveWriterKeyPair and derivedWriterKey are deterministic and distinct across files and devices', () => {
  const seed = b4a.alloc(32, 1)
  const devA = b4a.alloc(32, 2)
  const devB = b4a.alloc(32, 3)

  const kp1 = deriveWriterKeyPair(seed, devA, 'sheet-1')
  const kp2 = deriveWriterKeyPair(seed, devA, 'sheet-1')
  assert.ok(b4a.equals(kp1.publicKey, kp2.publicKey))
  assert.ok(b4a.equals(kp1.secretKey, kp2.secretKey))

  const wk1 = derivedWriterKey(seed, devA, 'sheet-1')
  const wk1Hex = derivedWriterKey(seed, hex(devA), 'sheet-1')
  assert.equal(wk1, wk1Hex)

  assert.notEqual(wk1, derivedWriterKey(seed, devA, 'sheet-2'))
  assert.notEqual(wk1, derivedWriterKey(seed, devB, 'sheet-1'))
  assert.notEqual(wk1, derivedWriterKey(b4a.alloc(32, 9), devA, 'sheet-1'))
})

test('keyring.devices merges, filters removed devices and caps at MAX_DEVICES', () => {
  const k1 = 'a'.repeat(64)
  const k2 = 'b'.repeat(64)
  const k3 = 'c'.repeat(64)
  const a = clean({ v: 1, devices: { [k1]: { at: 100, v: 1 }, [k2]: { at: 200, v: 1 } } })
  const b = clean({ v: 1, devices: { [k2]: { at: 250, v: 1 }, [k3]: { at: 300, v: 1 } }, removedDevices: { [k1]: { at: 400, removed: true } } })
  const m = merge(a, b, 500)
  assert.deepEqual(devicesOf(m).sort(), [k2, k3])
  assert.equal(m.devices[k2].at, 250)

  const many = {}
  for (let i = 0; i < MAX_DEVICES + 5; i++) many[i.toString(16).padStart(64, '0')] = { at: i + 1, v: 1 }
  const capped = clean({ v: 1, devices: many })
  assert.equal(Object.keys(capped.devices).length, MAX_DEVICES)
})

test('a linked phone edits a newly created file via seeder without the creator returning', async (t) => {
  const testnet = await createTestnet(3)
  const mkSwarm = ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap })
  const engines = []
  const mk = async (dir) => {
    const e = createSheetEngine({ corestore: new Corestore(dir), createSwarm: mkSwarm, keyringGapMs: 500 })
    engines.push(e)
    await e.init({})
    return e
  }
  const seeder = await createSeeder({ dataDir: tmpDir(), bootstrap: testnet.bootstrap })
  t.after(async () => {
    for (const e of engines) { try { await e.close() } catch {} }
    try { await seeder.close() } catch {}
    await testnet.destroy()
    cleanup()
  })

  const dirA = tmpDir()
  const dirB = tmpDir()
  const A = await mk(dirA)
  await call(A, 'seeder:pair', { link: seeder.openPairing().link })
  const sk = hex(seeder.seederKey)
  const keys = deriveKeys(b4a.from(A.identity.secretKey.subarray(0, 32)))
  const onSeeder = async (e) => {
    const rec = await e.seeding.keyringGet(sk, hex(keys.locator)).catch(() => null)
    return rec ? open(rec, keys) : null
  }
  const seederHasAll = async (base) => {
    await base.update()
    const cores = [...base.activeWriters].map((w) => w.core)
    for (const c of cores) {
      if (!c.length) continue
      const held = seeder.peer.store.get({ key: c.key })
      await held.ready()
      const ok = held.contiguousLength >= c.length
      await held.close()
      if (!ok) return false
    }
    return cores.length > 0
  }

  // Link Phone (B) directly to Laptop (A), then close Phone so it is offline.
  const { link } = await call(A, 'link:start')
  let B = await mk(dirB)
  const joined = await linkDevice(A, B, { link })
  assert.equal(joined.restart, true)
  await B.close()
  B = await mk(dirB)
  await call(B, 'seeder:pair', { link: seeder.openPairing().link })
  const devB = hex(B.swarm.keyPair.publicKey)
  await B.close()

  // Laptop creates a new file while Phone is off, backs it up to the seeder and closes permanently.
  const made = (await call(A, 'sheet:create', { title: 'Offline ready' })).sheetId
  await call(A, 'sheet:setCell', { sheetId: made, row: 1, col: 1, input: 'from laptop' })
  await waitFor('seeder keyring lists the new file', async () => !!(await onSeeder(A))?.files[made], { timeout: 20000 })
  await A.seeding.sweep()
  await waitFor('seeder listed in file view', async () => !!(await A.bases.get(made).view.get('seeder/' + sk))?.value, { timeout: 15000 })
  await waitFor('seeder has the file blocks', () => seederHasAll(A.bases.get(made)), { timeout: 30000, interval: 1000 })
  // Check that B's derived writer key is already in device/<writerKey>.
  const expectedB = derivedWriterKey(A.identity.secretKey.subarray(0, 32), devB, made, A.store.manifestVersion)
  assert.ok((await A.bases.get(made).view.get('device/' + expectedB))?.value, 'B was pre-admitted at creation')

  // Also check a removed device is NOT pre-admitted on new files.
  const devC = 'c'.repeat(64)
  await A.devices.remember(devC)
  await A.devices.remove(devC)
  const afterRemove = (await call(A, 'sheet:create', { title: 'After remove' })).sheetId
  const expectedRemoved = derivedWriterKey(A.identity.secretKey.subarray(0, 32), devC, afterRemove, A.store.manifestVersion)
  assert.equal((await A.bases.get(afterRemove).view.get('device/' + expectedRemoved))?.value || null, null, 'removed device is not pre-admitted')

  await A.close()

  // Phone wakes up alone (Laptop is permanently off), pulls `made` from the seeder and writes immediately.
  B = await mk(dirB)
  await B.keyring.run({ force: true })
  await waitFor('B opens the new file from the seeder', async () => (await listed(B)).includes(made), { timeout: 30000 })
  await waitFor('B has the laptop edit', async () => (await grid(B, made))['1,1'] === 'from laptop', { timeout: 30000 })
  await waitFor('B is immediately writable without A online', async () => B.bases.get(made)?.writable === true && (await call(B, 'sheet:view', { sheetId: made })).myRole === 'owner', { timeout: 30000 })
  await call(B, 'sheet:setCell', { sheetId: made, row: 2, col: 1, input: 'from phone alone' })
  await waitFor('B sees its own edit', async () => (await grid(B, made))['2,1'] === 'from phone alone', { timeout: 10000 })
})
