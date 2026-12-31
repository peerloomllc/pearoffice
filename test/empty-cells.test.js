// An empty cell in a formula is 0, "" or FALSE, whichever the formula needs,
// named directly or found by a lookup. The answers are Excel's.

const test = require('node:test')
const assert = require('node:assert/strict')
const model = require('../src/sheet/sheetModel')
const { evaluateSheet } = require('../src/sheet/formula')

// A1:A3 is 1, 2, 3 and B1:B3 is empty, a formula that shows an empty cell,
// and 30.
function answers (formulas) {
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Empty' })
  const tab = model.tabIds(doc)[0]
  model.setCells(doc, tab, 1, 1, [['1', ''], ['2', '=B9'], ['3', '30']])
  formulas.forEach((f, i) => model.setCell(doc, tab, 11 + i, 6, f))
  const values = evaluateSheet(doc).get(tab)
  return formulas.map((f, i) => { const v = values.get((11 + i) + ',6'); return [f, v.error || v.value] })
}
const check = (expected) => assert.deepEqual(answers(Object.keys(expected)), Object.entries(expected))

test('an empty cell equals "", 0 and FALSE', () => {
  check({
    '=B1=""': true,
    '=""=B1': true,
    '=B1<>""': false,
    '=B1=0': true,
    '=B1=FALSE': true,
    '=B1<1': true,
    '=B1=C1': true,
    '=IF(B1="","empty","full")': 'empty',
    '=IF(B2="","empty","full")': 'empty',
    '=IF(B3="","empty","full")': 'full',
    '=SUM((B1:B3="")*1)': 2
  })
})

test('a function takes an empty cell as 0, "" or FALSE', () => {
  check({
    '=ROUND(B1,0)': 0,
    '=ABS(B1)': 0,
    '=INT(B1)': 0,
    '=MOD(B1,3)': 0,
    '=SQRT(B1)': 0,
    '=EXP(B1)': 1,
    '=B1%': 0,
    '=LEN(B1)': 0,
    '=LEFT(B1,2)&"x"': 'x',
    '=CONCATENATE(B1,"y")': 'y',
    '=TEXT(B1,"0.00")': '0.00',
    '=REPT("a",B1)&"x"': 'x',
    '=NOT(B1)': true,
    '=EXACT(B1,"")': true,
    '=DATE(2026,1,B1)': 46022,
    '=IFERROR(B1,1)+5': 5,
    '=IFERROR(1/0,B1)+5': 5,
    '=IFNA(B1,1)+5': 5,
    '=IFS(TRUE,B1)+5': 5
  })
})

test('a lookup that finds an empty cell gives an empty cell', () => {
  for (const found of ['VLOOKUP(1,A1:B3,2)', 'VLOOKUP(2,A1:B3,2,FALSE)', 'XLOOKUP(1,A1:A3,B1:B3)', 'LOOKUP(1,A1:A3,B1:B3)', 'INDEX(A1:B3,1,2)', 'CHOOSE(1,B1)', 'SWITCH(1,1,B1)']) {
    check({
      ['=' + found + '+5']: 5,
      ['=SUM(' + found + ',5)']: 5,
      ['=' + found + '&"x"']: 'x',
      ['=' + found + '=""']: true,
      ['=IF(' + found + '="","empty","full")']: 'empty',
      ['=ROUND(' + found + ',0)']: 0,
      ['=IFERROR(' + found + ',"none")&"x"']: 'x'
    })
  }
  check({ '=VLOOKUP(3,A1:B3,2)': 30, '=VLOOKUP(9,A1:B3,2,FALSE)': '#N/A' })
})

test('whole columns and rows with $', () => {
  check({
    '=SUM($A:$A)': 6,
    '=SUM($A:A)': 6,
    '=SUM(A:$B)': 36,
    '=COUNTIF($A:$A,2)': 1,
    '=SUM($3:$3)': 33,
    '=SUM($1:3)': 36,
    '=VLOOKUP(3,$A:$B,2,FALSE)': 30
  })
})
