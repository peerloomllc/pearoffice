// A file a linked device got through the seeder becomes editable there without
// the two devices being online together
// (proposals/2026-12-08-edit-access-via-seeder.md, pearoffice #334: a document
// made on a laptop reached the phone but stayed on "Getting edit access...").

const test = require('node:test')
const assert = require('node:assert/strict')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const b4a = require('b4a')
const sodium = require('sodium-universal')
const { createSheetEngine } = require('../src/worklet/engine')
const { createSeeder } = require('../src/seeder/seeder')
const { deriveKeys, open, clean } = require('../src/worklet/keyring')
const { deviceProof } = require('../src/worklet/membership')
const { tmpDir, cleanup, waitFor, call, grid } = require('./helpers')

const hex = (buf) => b4a.toString(buf, 'hex')
const listed = async (e) => (await call(e, 'file:list')).map((f) => f.sheetId)

test('a linked device gets edit access through the seeder', async (t) => {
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

  // The laptop (A), with a seeder, and the phone (B) linked by the phrase.
  const dirA = tmpDir()
  const dirB = tmpDir()
  let A = await mk(dirA)
  await call(A, 'seeder:pair', { link: seeder.openPairing().link })
  const first = (await call(A, 'sheet:create', { title: 'First' })).sheetId
  const keys = deriveKeys(b4a.from(A.identity.secretKey.subarray(0, 32)))
  const sk = hex(seeder.seederKey)
  const onSeeder = async (e) => {
    const rec = await e.seeding.keyringGet(sk, hex(keys.locator)).catch(() => null)
    return rec ? open(rec, keys) : null
  }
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
  await waitFor('the laptop\'s file list is on the seeder', async () => !!(await onSeeder(A))?.files[first], { timeout: 20000 })
  const { phrase } = await call(A, 'link:phrase')
  let B = await mk(dirB)
  assert.equal((await call(B, 'app:restorePhrase', { phrase })).restart, true)
  await B.close()
  B = await mk(dirB)
  await waitFor('the phone\'s restore is done', async () => (await call(B, 'app:restoreStatus'))?.state === 'done', { timeout: 60000 })
  await waitFor('the phone has First', async () => (await listed(B)).includes(first), { timeout: 30000 })
  await call(B, 'seeder:pair', { link: seeder.openPairing().link })
  await B.close()

  let made
  let writerB
  const forgedKey = 'f'.repeat(64)
  await t.test('made on the laptop while the phone is off', async () => {
    made = (await call(A, 'sheet:create', { title: 'Made on the laptop' })).sheetId
    await call(A, 'sheet:setCell', { sheetId: made, row: 1, col: 1, input: 'from the laptop' })
    await waitFor('the seeder\'s file list has it', async () => !!(await onSeeder(A))?.files[made], { timeout: 20000 })
    await waitFor('the seeder has the file\'s blocks', () => seederHasAll(A.bases.get(made)), { timeout: 30000 })
    // A request signed by someone else, left in the laptop's own keyring:
    // the laptop must not let that device in.
    const other = { publicKey: b4a.alloc(32), secretKey: b4a.alloc(64) }
    sodium.crypto_sign_keypair(other.publicKey, other.secretKey)
    const forged = deviceProof({ sheetId: made, identity: other, writerKey: forgedKey })
    forged.identity = hex(A.identity.publicKey) // claims to be you; the signature says otherwise
    const last = (await A.localDb.get('keyring:local')).value
    const k = clean(last.keyring)
    k.admits = k.admits || {}
    k.admits[made + ':' + forgedKey] = { at: Date.now(), proof: forged }
    await A.localDb.put('keyring:local', { ...last, keyring: k })
    await A.close()
  })

  await t.test('the phone opens it read only and leaves a request', async () => {
    B = await mk(dirB)
    await waitFor('the phone has its content', async () => (await listed(B)).includes(made) && (await grid(B, made))['1,1'] === 'from the laptop', { timeout: 30000 })
    const base = B.bases.get(made)
    assert.equal(base.writable, false, 'not editable yet')
    writerB = hex(base.local.key)
    await waitFor('the request is on the seeder', async () => {
      const k = await onSeeder(B)
      return !!(k && k.admits[made + ':' + writerB] && !k.admits[made + ':' + writerB].removed)
    }, { timeout: 20000 })
    await B.close()
  })

  await t.test('the laptop, alone, lets the phone in', async () => {
    A = await mk(dirA)
    const base = A.bases.get(made)
    await waitFor('the laptop admitted the phone', async () => {
      await base.update()
      return !!(await base.view.get('device/' + writerB))
    }, { timeout: 30000 })
    assert.equal(await base.view.get('device/' + forgedKey), null, 'the forged request was refused')
    await waitFor('the seeder has the admit', () => seederHasAll(base), { timeout: 30000 })
    await A.close()
  })

  await t.test('the phone, alone, can edit', async () => {
    B = await mk(dirB)
    await waitFor('the phone is a writer', async () => {
      const base = B.bases.get(made)
      if (!base) return false
      await base.update()
      return base.writable
    }, { timeout: 30000 })
    await call(B, 'sheet:setCell', { sheetId: made, row: 2, col: 1, input: 'from the phone' })
    assert.equal((await grid(B, made))['2,1'], 'from the phone')
    await waitFor('the request is marked done on the seeder', async () => {
      const k = await onSeeder(B)
      return !!(k && k.admits[made + ':' + writerB]?.removed)
    }, { timeout: 20000 })
  })
})
