// How much work a formula may do (src/sheet/formula/limits.js): counted in
// steps, so every device stops the same formulas and shows the same cells.

const test = require('node:test')
const assert = require('node:assert/strict')
const { evaluateSheet } = require('../src/sheet/formula')
const model = require('../src/sheet/sheetModel')
const { Stopped, newMeter, metered, spend, FORMULA_STEPS } = require('../src/sheet/formula/limits')
const { givesOneValue } = require('../src/sheet/formula/oneValue')
const { inputs, cases } = require('./fixtures/function-corpus')

const at = (a1) => { const m = /^([A-Z]+)(\d+)$/.exec(a1); return [Number(m[2]), [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)] }
// cells: { A1: input } or a list of [row, col, input]
function sheet (cells) {
  const list = Array.isArray(cells) ? cells : Object.entries(cells).map(([a1, v]) => [...at(a1), String(v)])
  const doc = model.createDoc()
  model.importTabs(doc, { title: 't', tabs: [{ name: 'S', cells: list, widths: {} }] })
  const out = evaluateSheet(doc).get(model.tabIds(doc)[0])
  return (a1) => out.get(at(a1).join(',')) || {}
}
const stopped = (kind) => (c) => { assert.equal(c.error, '#LIMIT!'); assert.equal(c.stopped.kind, kind) }

test('a formula that needs too many steps is stopped, the others are worked out', () => {
  const v = sheet({
    A1: '=SUM(SEQUENCE(9000,9000))', A2: '=SEQUENCE(1000000000)', A3: '=POISSON.DIST(1000000000,5,TRUE)', A4: '=WORKDAY(1,1E+300)', A5: '=DEC2BIN(9,1E+300)',
    B1: '=SUM(SEQUENCE(1000,1000))', B2: '=LEN(REPT("ab",1000))'
  })
  for (const a of ['A1', 'A2', 'A3', 'A4', 'A5']) stopped('formula')(v(a))
  assert.equal(v('B1').value, 500000500000)
  assert.equal(v('B2').value, 2000)
})

test('a text of more than 1,000,000 characters is not made', () => {
  const v = sheet({ A1: '=LEN(REPT("x",1000001))', A2: '=LEN(REPT("x",1000000))', A3: '=CONCAT(REPT("x",600000),REPT("x",600000))', A4: '=SUBSTITUTE(REPT("x",900000),"x","yy")', A5: '=REPT("x",600000)&REPT("x",600000)', A6: '=TEXTJOIN(REPT("-",900),TRUE,SEQUENCE(2000))' })
  for (const a of ['A1', 'A3', 'A4', 'A5', 'A6']) stopped('text')(v(a))
  assert.equal(v('A2').value, 1000000)
})

test('a formula that reads a stopped one is stopped too, and says which', () => {
  const v = sheet({ A1: '=SUM(SEQUENCE(9000,9000))', A2: '=A1+1', A3: '=IFERROR(A1,0)', A4: '=SUM(A1:A2)', A5: '=IF(TRUE,5,A1)', A6: '=COUNTIF(A1:A2,1)' })
  for (const [a, row] of [['A2', 1], ['A3', 1], ['A4', 1], ['A6', 1]]) { stopped('uses')(v(a)); assert.deepEqual(v(a).stopped.cell, { tab: 'S', row, col: 1 }) }
  assert.equal(v('A5').value, 5)
})

test('the formulas of a file together are limited, small ones still work', () => {
  const cells = [[1, 1, '=SUM(1,2)']]
  for (let r = 1; r <= 30; r++) cells.push([r, 2, '=SUM(SEQUENCE(1100000)+' + r + ')'])
  for (let r = 41; r <= 60; r++) cells.push([r, 1, '=SUM(1,' + r + ')'])
  const v = sheet(cells)
  assert.equal(v('B1').value, 605000550000 + 1100000)
  stopped('file')(v('B30'))
  assert.equal(v('A60').value, 61)
}, { timeout: 60000 })

test('the steps of a refused formula do not count for the file', () => {
  const m = newMeter()
  metered(m, () => { assert.throws(() => spend(FORMULA_STEPS + 1), Stopped); assert.throws(() => spend(NaN), Stopped); spend(5) })
  assert.equal(m.file, 5)
})

test('a chain of cells may have any length, in either direction', () => {
  const n = 5000
  for (const f of [(r) => '=A' + (r + 1) + '+1', (r) => '=IF(TRUE,A' + (r + 1) + '+1,0)', (r) => '=-(-A' + (r + 1) + ')+1']) {
    const cells = [[n, 1, '1']]
    for (let r = 1; r < n; r++) cells.push([r, 1, f(r)])
    const v = sheet(cells)
    assert.equal(v('A1').value, n)
    assert.equal(v('A2500').value, 2501)
  }
})

test('a long circle is an error in all its cells', () => {
  const n = 2000
  const cells = []
  for (let r = 1; r < n; r++) cells.push([r, 1, '=A' + (r + 1) + '+1'])
  const v = sheet([...cells, [n, 1, '=A1+1']])
  for (const a of ['A1', 'A2', 'A1000', 'A2000']) assert.equal(v(a).error, '#CIRCULAR!')
})

test('up to 64 levels of brackets', () => {
  const nest = (k) => '=' + 'IF(TRUE,'.repeat(k) + '1' + ')'.repeat(k)
  const v = sheet({ A1: nest(64), A2: nest(65), A3: '="' + '('.repeat(200) + '"' })
  assert.equal(v('A1').value, 1)
  stopped('levels')(v('A2'))
  assert.equal(v('A3').value.length, 200)
})

// What long lists did depended on the device: they were handed on as
// separate arguments.
test('functions over lists of any length', () => {
  const v = sheet({
    A1: '=MAX(SEQUENCE(200000))', A2: '=MIN(SEQUENCE(200000))', A3: '=MAXA(SEQUENCE(200000))', A4: '=AVERAGEA(SEQUENCE(200000))', A5: '=MEDIAN(SEQUENCE(200000))',
    A6: '=LARGE(SEQUENCE(200000),2)', A7: '=SUBTOTAL(4,SEQUENCE(200000))', A8: '=AGGREGATE(14,6,SEQUENCE(200000),3)', A9: '=RANK.EQ(5,SEQUENCE(200000))', A10: '=PERCENTRANK.INC(SEQUENCE(200001),100001)',
    A11: '=ROWS(SORT(SEQUENCE(200000),1,-1))', A12: '=COUNT(HSTACK(SEQUENCE(1,200000),1))', A13: '=FACTDOUBLE(1000000)', A14: '=PERMUT(1000000,3)', A15: '=MULTINOMIAL(2,1000000)'
  })
  const want = { A1: 200000, A2: 1, A3: 200000, A4: 100000.5, A5: 100000.5, A6: 199999, A7: 200000, A8: 199998, A9: 199996, A10: 0.5, A11: 200000, A12: 200001 }
  for (const [a, x] of Object.entries(want)) assert.equal(v(a).value, x, a)
  assert.equal(v('A13').error, '#NUM!')
  for (const a of ['A14', 'A15']) assert.ok(['#NUM!', '#VALUE!'].includes(v(a).error), a + ' ' + v(a).error)
})

test('lookups in the same column on every row of a large sheet', () => {
  const n = 20000
  const cells = []
  for (let r = 1; r <= n; r++) cells.push([r, 1, 'K' + r], [r, 2, String(r * 2)], [r, 3, `=VLOOKUP(A${n + 1 - r},A:B,2,FALSE)`], [r, 4, `=COUNTIF(A:A,A${r})`], [r, 5, `=SUMIFS(B:B,A:A,A${r})`], [r, 6, `=XLOOKUP(A${r},A:A,B:B)`], [r, 7, `=MATCH(A${r},A:A,0)`])
  const start = Date.now()
  const v = sheet(cells)
  assert.ok(Date.now() - start < 60000)
  assert.deepEqual(['C1', 'D7', 'E7', 'F9', 'G20000'].map((a) => v(a).value), [n * 2, 1, 14, 18, n])
})

// Every function with one of its arguments made very large. Not one may keep
// the sheet waiting; the time allowed is far above what the steps come to.
test('no function runs away with a large argument', () => {
  const NUMBER = /(?<![A-Z\d.$"])-?\d+(\.\d+)?(?![\d:(]|\.\d)/g
  const RANGE = /\$?[A-Z]{1,2}\$?\d+:\$?[A-Z]{1,2}\$?\d+/g
  const base = Object.entries(inputs).map(([a1, v]) => [...at(a1), v])
  const slow = []
  let seen = 0
  for (const [, f] of cases) {
    const swap = (m, x) => f.slice(0, m.index) + x + f.slice(m.index + m[0].length)
    const outside = (m) => (f.slice(0, m.index).match(/"/g) || []).length % 2 === 0
    const forms = [...f.matchAll(NUMBER)].filter(outside).flatMap((m) => [swap(m, '1000000000'), swap(m, '1E+300')])
    forms.push(...[...f.matchAll(RANGE)].map((m) => swap(m, 'SEQUENCE(20000)')))
    const start = Date.now()
    sheet([...base, ...forms.map((x, i) => [30 + i, 40, x])])
    seen += forms.length
    if (Date.now() - start > 15000) slow.push(f + ' took ' + (Date.now() - start) + ' ms')
  }
  assert.deepEqual(slow, [])
  assert.ok(seen > 900, seen + ' formulas')
})

// Only a formula that may give several values has to be worked out to know
// whether it fills an empty cell (src/sheet/formula/oneValue.js).
test('a formula said to give one value never gives several', () => {
  let one = 0
  for (const file of ['function-corpus', 'lift-corpus', 'spill-corpus', 'formula-corpus']) {
    const corpus = require('./fixtures/' + file)
    const base = Object.entries(corpus.inputs).map(([a1, v]) => [...at(a1), String(v)])
    for (const [, f] of corpus.cases) {
      const doc = model.createDoc()
      model.importTabs(doc, { title: 't', tabs: [{ name: 'S', cells: [...base, [200, 60, f]], widths: {} }] })
      const id = model.tabIds(doc)[0]
      const stored = [...doc.getMap('tab:' + id).get('cells').values()].pop()
      assert.ok(stored.length >= 3 && stored[0] === '=')
      assert.equal(givesOneValue(stored), givesOneValue(f), f)
      if (!givesOneValue(f)) continue
      one++
      const v = evaluateSheet(doc).get(id).get('200,60')
      assert.ok(!v.spill && !v.blocked, f)
    }
  }
  assert.ok(one > 480, one + ' formulas')
  for (const f of ['=A1:A3*2', '=IF(A1:A3>1,1,2)', '=INDEX(A1:C9,0,1)', '=INDEX(A1:C9,B1,1)', '=XLOOKUP(A1,A:A,B:C)', '={1,2}', '=B1#', '=ROW(A1:A3)', '=Several', '=UNKNOWN(1)', '=(A1,B1)', '=SUM(']) assert.equal(givesOneValue(f, () => false), false, f)
  for (const f of ['=SUM(A1:A3*2)', "='My tab'!A1+1", '=INDEX(A1:C9,MATCH(B1,A1:A9,0),1)', '=XLOOKUP(A1,A:A,B:B)', '=One*2']) assert.equal(givesOneValue(f, (name) => name === 'One'), true, f)
})

test('a total above or left of a spill counts it', () => {
  const v = sheet({ A1: '=SUM(B1:B5)', B1: '=SEQUENCE(5)', C1: '=B3', D9: '=COUNT(A10:E12)', A10: '=SEQUENCE(3,5)' })
  assert.deepEqual([v('A1').value, v('B1').spill, v('C1').value, v('D9').value], [15, { rows: 5, cols: 1 }, 3, 15])
})

test('formulas that may spill, all depending on one another, above empty cells', () => {
  const n = 1500
  const cells = [[1, 1, '=COUNT(D1:D' + n + ')'], [1, 5, '1']]
  for (let r = 1; r <= n; r++) cells.push([r, 2, `=INDEX(E1:E2,1,$E$1)+A1`], [r, 3, `=INDEX(E1:E2,1,$E$1)+COUNT(D${r}:D${n})`])
  const start = Date.now()
  const v = sheet(cells)
  assert.ok(Date.now() - start < 30000)
  assert.deepEqual([v('A1').value, v('B7').value, v('C7').value], [0, 1, 1])
})

test('VLOOKUP and MATCH in a sorted column of a large sheet', () => {
  const n = 20000
  const cells = [[1, 1, 'Head'], [1, 2, 'Name']]
  for (let r = 2; r <= n; r++) cells.push([r, 1, String((r - 1) * 10)], [r, 2, 'N' + (r - 1)], [r, 3, `=VLOOKUP(${(r - 1) * 10 + 5},A:B,2)`], [r, 4, `=MATCH(${(r - 1) * 10},A:A)`])
  cells[2 * 2 + 40][2] = '=0+200' // a formula in the column
  const v = sheet(cells)
  assert.deepEqual([v('C2').value, v('C777').value, v('D2').value, v('D20000').value], ['N1', 'N776', 2, 20000])
  const small = sheet({ A1: 1, A2: 1, A3: 3, A4: 'x', A5: 3, A6: 7, B1: 'a', B2: 'b', B3: 'c', B4: 'd', B5: 'e', B6: 'f', D1: '=MATCH(3,A1:A6)', D2: '=MATCH(3,A1:A6)', D3: '=MATCH(0,A1:A6)', D4: '=MATCH(9,A1:A6)', D5: '=VLOOKUP(5,A1:B6,2)', D6: '=VLOOKUP(5,A1:B6,2)', D7: '=VLOOKUP(0,A1:B6,2)', D8: '=VLOOKUP(1,A1:B6,3)' })
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((r) => small('D' + r).value ?? small('D' + r).error), [5, 5, '#N/A', 6, 'e', 'e', '#N/A', '#REF!'])
})
