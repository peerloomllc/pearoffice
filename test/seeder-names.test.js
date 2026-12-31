// Names for the seeders this device is paired with: kept in localDb
// `seeders:<key>` on this device only.

const test = require('node:test')
const assert = require('node:assert/strict')
const b4a = require('b4a')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { createSeeder } = require('../src/seeder/seeder')
const { tmpDir, cleanup, waitFor, call } = require('./helpers')

test('seeder names', async (t) => {
  const testnet = await createTestnet(3)
  const dir = tmpDir()
  let engine = null
  const start = async () => {
    engine = createSheetEngine({ corestore: new Corestore(dir), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap }) })
    await engine.init({})
  }
  const seeder = await createSeeder({ dataDir: tmpDir(), bootstrap: testnet.bootstrap })
  t.after(async () => {
    try { await engine.close() } catch {}
    try { await seeder.close() } catch {}
    await testnet.destroy()
    cleanup()
  })
  const names = async () => Object.fromEntries((await call(engine, 'seeder:list')).map((s) => [s.seederKey.slice(0, 2), s.name]))
  const old = (c) => c.repeat(64)

  await t.test('those paired by an older version get one at the first start, the oldest first', async () => {
    await start()
    await engine.localDb.put('seeders:' + old('a'), { seederKey: old('a'), pairedAt: 3000 })
    await engine.localDb.put('seeders:' + old('b'), { seederKey: old('b'), pairedAt: 1000 })
    await engine.close()
    await start()
    assert.deepEqual(await names(), { aa: 'Seeder 2', bb: 'Seeder' })
    assert.equal((await call(engine, 'seeder:list'))[0].pairedAt, 3000)
  })

  await t.test('renaming stays, an empty name changes nothing', async () => {
    await call(engine, 'seeder:rename', { seederKey: old('b'), name: 'Living room' })
    await call(engine, 'seeder:rename', { seederKey: old('a'), name: '' })
    await call(engine, 'seeder:rename', { seederKey: old('c'), name: 'Unknown' })
    await engine.close()
    await start()
    assert.deepEqual(await names(), { aa: 'Seeder 2', bb: 'Living room' })
    await call(engine, 'seeder:rename', { seederKey: old('b'), name: 'x'.repeat(90) })
    assert.equal((await names()).bb, 'x'.repeat(40))
  })

  await t.test('a new one gets the first free name, pairing again keeps it, and no file holds it', async () => {
    const key = b4a.toString(seeder.seederKey, 'hex')
    const nameOf = async () => (await call(engine, 'seeder:list')).find((s) => s.seederKey === key).name
    const { sheetId } = await call(engine, 'sheet:create', { title: 'Trip' })
    await call(engine, 'seeder:pair', { link: seeder.openPairing().link })
    assert.equal(await nameOf(), 'Seeder')
    await call(engine, 'seeder:rename', { seederKey: key, name: 'Attic' })
    await call(engine, 'seeder:pair', { link: seeder.openPairing().link, name: 'Seeder on this computer' })
    assert.equal(await nameOf(), 'Attic')
    await waitFor('listed in the file', async () => !!(await engine.bases.get(sheetId).view.get('seeder/' + key)))
    assert.equal(JSON.stringify((await engine.bases.get(sheetId).view.get('seeder/' + key)).value).includes('Attic'), false)
    const view = await call(engine, 'seeder:sheet', { sheetId })
    assert.equal(view.names[key], 'Attic')
  })
})
