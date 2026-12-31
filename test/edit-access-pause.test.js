// Edit access goes away for a few ms while Autobase sorts what came in,
// mostly right after joining. An edit waits for it to come back
// (src/worklet/fileMethods.js, requireEdit), but not for ever.

const test = require('node:test')
const assert = require('node:assert/strict')
const Y = require('yjs')
const b4a = require('b4a')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { tmpDir, cleanup, call } = require('./helpers')

test('an edit waits while edit access is away for a moment', async (t) => {
  const testnet = await createTestnet(1)
  const engine = createSheetEngine({ corestore: new Corestore(tmpDir()), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap }) })
  t.after(async () => { await engine.close(); await testnet.destroy(); await cleanup() })
  await engine.init({})
  // Takes access away; `back`: the next update brings it back.
  const pause = (sheetId, back) => {
    const base = engine.bases.get(sheetId)
    const writer = base.localWriter
    writer.isRemoved = true
    base.update = () => new Promise((resolve) => { if (back) setTimeout(() => { writer.isRemoved = false; resolve() }, 50) })
    return () => { writer.isRemoved = false; delete base.update }
  }

  const sheet = await call(engine, 'sheet:create', { title: 'S' })
  const set = (row) => call(engine, 'sheet:setCell', { sheetId: sheet.sheetId, row, col: 1, input: 'x' })
  let resume = pause(sheet.sheetId, true)
  await set(1)
  resume()

  for (const kind of ['doc', 'slides']) {
    const { sheetId } = await call(engine, kind + ':create', { title: 'D' })
    const doc = new Y.Doc()
    Y.applyUpdate(doc, b4a.from((await call(engine, kind + ':state', { sheetId })).state, 'base64'))
    let update = null
    doc.on('update', (u) => { update = b4a.toString(u, 'base64') })
    doc.getMap('meta').set('title', 'Changed')
    resume = pause(sheetId, true)
    await call(engine, kind + ':update', { sheetId, update })
    resume()
    assert.equal((await call(engine, kind + ':state', { sheetId })).title, 'Changed', kind)
  }

  // It does not come back.
  resume = pause(sheet.sheetId, false)
  const start = Date.now()
  await assert.rejects(set(2), /Still getting edit access/)
  assert.equal(Date.now() - start < 5000, true)
  resume()
  await set(3)
  const { cells } = await call(engine, 'sheet:view', { sheetId: sheet.sheetId })
  assert.deepEqual(cells.map((c) => c.row), [1, 3])
})
