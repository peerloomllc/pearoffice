// A big import goes in several changes so each one stays under what a
// device shares at once (src/worklet/yOps.js). The parts together must give
// the same sheet as one change would.

const test = require('node:test')
const assert = require('node:assert/strict')
const model = require('../src/sheet/sheetModel')
const { SEND_CHARS } = require('../src/worklet/yOps')

function payload (rows) {
  const cells = []
  const styles = []
  for (let r = 1; r <= rows; r++) {
    cells.push([r, 1, '2026-01-01'], [r, 2, String(r)], [r, 3, '=B' + r + '*2', '$#,##0.00'])
    styles.push([r, 2, { b: true, fill: '#ffeeaa' }])
  }
  return { tabs: [{ name: 'Log', cells, styles, validations: [{ range: 'B1:B1048576', type: 'number', op: 'gt', a: '0' }] }, { name: 'Notes', cells: [[1, 1, 'hi']] }], names: [] }
}

function fresh () {
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'x' })
  return doc
}

test('a big import splits into parts that each fit one change', () => {
  // Measured: a full part (50,000 units) is about 4.5 MB of update.
  const p = payload(3000) // 9,000 cells and 6,000 formats, in parts of 2,000
  const { first, more } = model.splitImport(p, 2000)
  assert.ok(more.length >= 6)
  const doc = fresh()
  const sizes = [model.importTabs(doc, first), ...more.map((part) => model.importMore(doc, part))].map((u) => Math.ceil(u.length / 3) * 4)
  assert.equal(sizes.every((n) => n < SEND_CHARS / 20), true)
  // The same as one change.
  const one = fresh()
  model.importTabs(one, p)
  const [a1, a2] = model.tabIds(doc)
  const [b1] = model.tabIds(one)
  for (const r of [1, 2, 1500, 2999, 3000]) {
    for (const c of [1, 2, 3]) {
      assert.equal(model.getInput(doc, a1, r, c), model.getInput(one, b1, r, c))
      assert.equal(JSON.stringify(model.getFormat(doc, a1, r, c)), JSON.stringify(model.getFormat(one, b1, r, c)))
    }
  }
  assert.equal(model.getFormat(doc, a1, 3000, 2).b, true)
  assert.equal(model.getInput(doc, a2, 1, 1), 'hi')
  // The rule fits the whole tab, not just the first part's rows.
  assert.equal(JSON.stringify(model.getValidations(doc, a1).map((v) => v.range)), JSON.stringify(model.getValidations(one, b1).map((v) => v.range)))
})

test('a small import stays one change', () => {
  const { first, more } = model.splitImport(payload(100))
  assert.equal(more.length, 0)
  assert.equal(first.tabs[0].cells.length, 300)
  assert.equal(first.tabs[0].styles.length, 100)
})

test('long text counts for more', () => {
  const cells = []
  for (let r = 1; r <= 1000; r++) cells.push([r, 1, 'x'.repeat(9000)])
  const { more } = model.splitImport({ tabs: [{ name: 'A', cells }] })
  assert.ok(more.length >= 1)
})

test('a file too big for one change imports and loads back', async (t) => {
  const Hyperswarm = require('hyperswarm')
  const Corestore = require('corestore')
  const createTestnet = require('@hyperswarm/testnet')
  const { createSheetEngine } = require('../src/worklet/engine')
  const { tmpDir, cleanup, call } = require('./helpers')
  const testnet = await createTestnet(3)
  const dir = tmpDir()
  const make = () => createSheetEngine({ corestore: new Corestore(dir), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap }) })
  let e = make()
  t.after(async () => { await e.close(); await testnet.destroy(); cleanup() })
  await e.init({})
  // 150,000 formulas: about 13 MB as one change, over the 11 MB a device shares.
  const cells = []
  for (let r = 1; r <= 37500; r++) for (let c = 1; c <= 4; c++) cells.push([r, c, c === 1 ? String(r) : '=A' + r + '*' + c])
  const { sheetId } = await call(e, 'sheet:import', { title: 'log', tabs: [{ name: 'Log', cells }] })
  await e.close()
  e = make()
  await e.init({})
  const v = await call(e, 'sheet:view', { sheetId })
  const at = (row, col) => { const x = v.cells.find((c) => c.row === row && c.col === col); return x ? x.input + ' -> ' + x.display : null }
  assert.equal(v.cells.length, 150000)
  assert.equal(at(1, 2), '=A1*2 -> 2')
  assert.equal(at(37500, 4), '=A37500*4 -> 150000')
})
