// New files reach your other devices through the seeder, even when the two are
// never online together (proposals/2026-12-04-new-files-via-seeder.md,
// peerloom-seeder #24: a file made on a phone never showed on the laptop unless
// both apps were open at once).

const test = require('node:test')
const assert = require('node:assert/strict')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { createSeeder } = require('../src/seeder/seeder')
const b4a = require('b4a')
const { deriveKeys, open } = require('../src/worklet/keyring')
const { tmpDir, cleanup, waitFor, call, grid } = require('./helpers')

const hex = (buf) => b4a.toString(buf, 'hex')

const listed = async (e) => (await call(e, 'file:list')).map((f) => f.sheetId)

test('a file made while your other device is off reaches it through the seeder', async (t) => {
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

  // The phone, with a seeder, and the laptop linked to it by the phrase.
  const dirA = tmpDir()
  const dirB = tmpDir()
  let A = await mk(dirA)
  await call(A, 'seeder:pair', { link: seeder.openPairing().link })
  const first = (await call(A, 'sheet:create', { title: 'First' })).sheetId
  const keys = deriveKeys(b4a.from(A.identity.secretKey.subarray(0, 32)))
  const sk = hex(seeder.seederKey)
  const onSeeder = async (id) => {
    const rec = await A.seeding.keyringGet(sk, hex(keys.locator)).catch(() => null)
    const k = rec && open(rec, keys)
    return !!(k && k.files[id] && !k.files[id].removed)
  }
  // Every writer and view core of a file, in full on the seeder.
  const seederHasAll = async (base) => {
    await base.update()
    const cores = [...base.activeWriters].map((w) => w.core)
    for (const v of base.views()) cores.push(v)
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
  await waitFor('the phone\'s file list is on the seeder', () => onSeeder(first), { timeout: 20000 })
  const { phrase } = await call(A, 'link:phrase')
  let B = await mk(dirB)
  assert.equal((await call(B, 'app:restorePhrase', { phrase })).restart, true)
  await B.close()
  B = await mk(dirB)
  // The restore must finish here. A restore still pending at the next start
  // would open the new file itself, which is not the path under test.
  await waitFor('the laptop\'s restore is done', async () => {
    const st = await call(B, 'app:restoreStatus')
    return !!(st && st.state === 'done')
  }, { timeout: 60000 })
  await waitFor('the laptop has First', async () => (await listed(B)).includes(first), { timeout: 30000 })
  await call(B, 'seeder:pair', { link: seeder.openPairing().link })
  await B.close()

  let made
  await t.test('made on the phone while the laptop is off', async () => {
    made = (await call(A, 'sheet:create', { title: 'Made on the phone' })).sheetId
    await call(A, 'sheet:setCell', { sheetId: made, row: 1, col: 1, input: 'from the phone' })
    // The phone writes its keyring within the settle time and its seeding
    // backs the file up; then it closes before the laptop starts.
    await waitFor('the seeder\'s file list has it', () => onSeeder(made), { timeout: 20000 })
    // The seeder takes the file's own blocks. A fixed 3 s was too short
    // under a full test run: the seeder sometimes had none of them yet.
    await waitFor('the seeder has the file\'s blocks', () => seederHasAll(A.bases.get(made)), { timeout: 30000 })
    await A.close()
  })

  await t.test('the laptop opens it from the seeder alone', async () => {
    B = await mk(dirB)
    await waitFor('the laptop lists it', async () => (await listed(B)).includes(made), { timeout: 30000 })
    await waitFor('the laptop has its content', async () => (await grid(B, made))['1,1'] === 'from the phone', { timeout: 30000 })
  })

  await t.test('a file removed on the laptop is not brought back', async () => {
    await call(B, 'sheet:removeLocal', { sheetId: made })
    await B.keyring.run({ force: true })
    await B.close()
    B = await mk(dirB)
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await B.keyring.run({ force: true })
    assert.equal((await listed(B)).includes(made), false)
  })
})
