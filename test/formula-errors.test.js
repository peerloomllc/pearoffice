// Errors in cells (src/sheet/formula/errors.js) and the closest match in
// VLOOKUP and HLOOKUP. The answers themselves are checked against LibreOffice
// in test/functions.test.js.

const test = require('node:test')
const assert = require('node:assert/strict')
const model = require('../src/sheet/sheetModel')
const { evaluateSheet } = require('../src/sheet/formula')
const { FIRST_ERROR } = require('../src/sheet/formula/errors')

const COLS = 'ABCDEFGH'
// { A1: input } -> { A1: value or error code }
function sheet (cells) {
  const doc = model.createDoc()
  model.initSheet(doc)
  const tab = model.tabIds(doc)[0]
  const at = (a1) => [Number(a1.slice(1)), COLS.indexOf(a1[0]) + 1]
  for (const [a1, v] of Object.entries(cells)) model.setCell(doc, tab, ...at(a1), String(v))
  const values = evaluateSheet(doc).get(tab)
  return Object.fromEntries(Object.keys(cells).map((a1) => {
    const v = values.get(at(a1).join(','))
    return [a1, v ? v.error || v.value : null]
  }))
}

test('every function over cells gives the first error in them, by its own name', () => {
  const wrong = []
  // What stands before the cells for those that need it.
  const before = { 'RANK.EQ': '1,', 'RANK.AVG': '1,', NPV: '0.1,', XNPV: '0.1,A1:A4,' }
  for (const name of FIRST_ERROR) {
    const call = `${name}(${before[name] || ''}A1:A4)`
    const got = sheet({ A1: 1, A2: '=NA()', A3: '=1/0', A4: 4, C1: '=' + call, D1: `=IFERROR(${call},"none")` })
    if (got.C1 !== '#N/A' || got.D1 !== 'none') wrong.push([name, got.C1, got.D1])
  }
  assert.deepEqual(wrong, [])
})

test('a total leaves out its own cell, and only that one', () => {
  assert.equal(sheet({ A1: 1, A2: 2, A3: '=SUM(A:A)' }).A3, 3)
  assert.equal(sheet({ A1: 1, A2: 2, A3: '=SUM(A1,A2,A3)' }).A3, 3)
  assert.equal(sheet({ A1: 1, A2: 2, A3: '=AVERAGE(A1:A3)' }).A3, 1.5)
  assert.equal(sheet({ A1: 1, A2: '=NA()', A3: '=SUM(A:A)' }).A3, '#N/A')
  // What a cell gets for itself is an ordinary error to every other cell.
  for (const f of ['=A2', '=A2+1', '=CHOOSE(1,A2)', '=IF(TRUE,A2)', '=MAX(A:A)']) {
    const got = sheet({ A1: 1, A2: f, B1: '=SUM(A1:A2)' })
    assert.match(String(got.B1), /^#/, f)
  }
})

test('totals that need each other are a circle, whichever comes first', () => {
  assert.deepEqual(sheet({ A1: '=SUM(B1:B2)', B1: '=A1+1', B2: 5 }), { A1: '#CIRCULAR!', B1: '#CIRCULAR!', B2: 5 })
  assert.deepEqual(sheet({ A1: '=B1+1', B1: '=SUM(A1:A2)', A2: 5 }), { A1: '#CIRCULAR!', B1: '#CIRCULAR!', A2: 5 })
})

test('VLOOKUP and HLOOKUP find what a plain search finds', () => {
  let seed = 1
  const random = (n) => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % n
  }
  const { VLOOKUP, HLOOKUP } = require('../src/sheet/formula/vendor/fast-formula-parser/formulas/functions/reference')
  const words = ['Apple', 'banana', 'Cherry', 'date', 'Elder']
  const plain = (v) => typeof v === 'string' ? v.toUpperCase() : v
  const found = (f, ...args) => { try { return f(...args.map((value) => ({ value, isArray: Array.isArray(value) }))) } catch (err) { return err.error } }
  const wrong = []
  for (let k = 0; k < 5000; k++) {
    const text = random(2) === 0
    const keys = Array.from({ length: 1 + random(6) }, () => text ? words[random(5)] : random(10)).sort((a, b) => plain(a) < plain(b) ? -1 : plain(a) > plain(b) ? 1 : 0)
    const table = keys.map((key, i) => [random(8) ? key : text ? 5 : 'x', i])
    const lookup = text ? [words[random(5)].toUpperCase(), words[random(5)].toLowerCase() + 'z'][random(2)] : random(12) - 1
    const same = table.filter(([key]) => typeof key === typeof lookup)
    for (const closest of [true, false]) {
      const hit = closest ? same.filter(([key]) => plain(key) <= plain(lookup)).pop() : same.find(([key]) => plain(key) === plain(lookup))
      const want = hit ? hit[1] : '#N/A'
      const v = found(VLOOKUP, lookup, table, 2, closest)
      const h = found(HLOOKUP, lookup, [table.map((r) => r[0]), table.map((r) => r[1])], 2, closest)
      if (v !== want || h !== want) wrong.push({ lookup, closest, table, want, v, h })
    }
  }
  assert.deepEqual(wrong.slice(0, 3), [])
})
