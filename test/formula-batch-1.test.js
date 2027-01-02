// Batch 1 formula fixes: repeated %, 1-cell VLOOKUP, single-row INDEX,
// CONCATENATE over a range, FLOOR(x, 0) and LOG edge cases.

const test = require('node:test')
const assert = require('node:assert/strict')
const model = require('../src/sheet/sheetModel')
const { evaluateSheet } = require('../src/sheet/formula')

test('batch 1 formula fixes match Excel', () => {
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Batch1' })
  const tab = model.tabIds(doc)[0]
  model.setCells(doc, tab, 1, 1, [['10', '20', '30']])
  const cases = [
    ['=50%%', 0.005],
    ['=200%%%', 0.0002],
    ['=VLOOKUP(10,A1:A1,1,FALSE)', 10],
    ['=VLOOKUP(10,A1,1,FALSE)', 10],
    ['=VLOOKUP(99,A1:A1,1,FALSE)', '#N/A'],
    ['=HLOOKUP(10,A1:A1,1,FALSE)', 10],
    ['=CEILING(4.7,0)', 0],
    ['=INDEX(A1:C1,3)', 30],
    ['=INDEX(A1:C1,1,3)', 30],
    ['=INDEX(A1:C1,2,1)', '#REF!'],
    ['=CONCATENATE(A1:C1)', '102030'],
    ['=FLOOR(4.7,0)', '#DIV/0!'],
    ['=FLOOR.MATH(4.7,0)', 0],
    ['=FLOOR.PRECISE(4.7,0)', 0],
    ['=LOG(8,0)', '#NUM!'],
    ['=LOG(0,10)', '#NUM!'],
    ['=LOG(8,1)', '#DIV/0!']
  ]
  cases.forEach(([f], i) => model.setCell(doc, tab, i + 3, 1, f))
  const v = evaluateSheet(doc).get(tab)
  cases.forEach(([f, want], i) => {
    const got = v.get((i + 3) + ',1')
    assert.equal(got.error || got.value, want, f)
  })
})
