// The basic functions against Excel's answers, and thousands of small
// formulas against LibreOffice's (test/fixtures/variations.js).

const test = require('node:test')
const assert = require('node:assert/strict')
const model = require('../src/sheet/sheetModel')
const { evaluateSheet } = require('../src/sheet/formula')
const SSF = require('../src/sheet/formula/vendor/fast-formula-parser/ssf/ssf')
const { variations, runVariations, same } = require('./fixtures/variations')
const agreed = require('./fixtures/variations.json')

function sheet (rows, formulas) {
  const doc = model.createDoc()
  model.importTabs(doc, { title: 'Basics', tabs: [{ name: 'Sheet1', cells: [...rows.flatMap((line, r) => line.map((v, c) => [r + 1, c + 1, v])), ...formulas.map((f, i) => [i + 1, 20, f])], widths: {} }] })
  const values = evaluateSheet(doc).get(model.tabIds(doc)[0])
  return formulas.map((f, i) => { const v = values.get((i + 1) + ',20') || {}; return [f, v.error || v.value] })
}
const check = (expected, rows = []) => assert.deepEqual(sheet(rows, Object.keys(expected)), Object.entries(expected))

test('thousands of small formulas give what LibreOffice gives', () => {
  const formulas = variations().filter((f) => f in agreed)
  assert.equal(formulas.length, Object.keys(agreed).length, 'the formulas changed: run node scripts/variation-expectations.js')
  assert.ok(formulas.length > 6900)
  const got = runVariations(formulas)
  assert.deepEqual(formulas.filter((f) => !same(got[f], agreed[f])).map((f) => f + ' gave ' + got[f] + ', expected ' + agreed[f]), [])
})

test('rounding', () => {
  check({
    '=ROUNDUP(5,0)': 5,
    '=ROUNDUP(0,0)': 0,
    '=ROUNDUP(12/12,0)': 1,
    '=ROUNDUP(4.2,0)': 5,
    '=ROUNDUP(-4.2,0)': -5,
    '=ROUNDUP(10,-1)': 10,
    '=ROUNDUP(1.1,1)': 1.1,
    '=ROUND(1.005,2)': 1.01,
    '=ROUND(-2.5,0)': -3,
    '=ROUND(5,400)': 5,
    '=TRUNC(2.3,2)': 2.3,
    '=FLOOR(2.3,0.1)': 2.3,
    '=CEILING(0.1+0.2,0.1)=0.3': true,
    '=FIXED(1234.567,0)': '1,235',
    '=FIXED(-1234.567,-1,TRUE)': '-1230',
    '=DOLLAR(1234.567,0)': '$1,235',
    '=DOLLAR(-1234.567,-2)': '($1,200)'
  })
})

test('a cell shows as many decimals as its format says, rounded as ROUND does', () => {
  const shown = (value, format) => SSF.format(format, value)
  assert.deepEqual([shown(1.005, '0.00'), shown(-1.005, '0.00'), shown(0.285, '#,##0.00'), shown(0.995, '0.00'), shown(-2.5, '0')], ['1.01', '-1.01', '0.29', '1.00', '-3'])
})

test('IF looks at what is in the cell', () => {
  check({
    '=IF(A1,"yes","no")': 'no',
    '=IF(B1,"yes","no")': 'yes',
    '=IF(C1,"yes","no")': 'no',
    '=IF(D1,"yes","no")': 'no',
    '=IF(E1,"yes","no")': '#VALUE!',
    '=IF("true",1,2)': 1,
    '=IF(A1,1)': false,
    '=IF(A1,1/0,3)': 3,
    '=IF(B1,,3)': 0,
    '=IF(A1:B1,1,2)': 2,
    '=SUM(IF(B1,A1:B1))': 5,
    '=ROW(IF(B1,A3,A4))': 3
  }, [['0', '5', 'FALSE', '', 'text']])
})

test('text is compared without regard to capitals, numbers at 15 digits', () => {
  check({
    '=A1="yes"': true,
    '=A1<>"YES"': false,
    '="a"<"B"': true,
    '=IF(A1="yes",1,2)': 1,
    '=SUMPRODUCT((A1:B1="YES")*1)': 2,
    '=SUMPRODUCT(--(A1:B1="YES"))': 2,
    '=SWITCH(A1,"no",1,"yes",2)': 2,
    '=EXACT(A1,"yes")': false,
    '=0.1+0.2=0.3': true,
    '=0.1+0.2>0.3': false,
    '=1=1.00000000000001': false,
    '=1=TRUE': false,
    '=--TRUE': 1,
    '=--"5"': 5
  }, [['Yes', 'yes']])
})

test('only numbers count in a range', () => {
  const rows = [['3'], ["'x"], ['=""'], ['TRUE'], [''], ['5'], ["'7"], ['-2'], ['FALSE'], ['5']]
  check({
    '=MEDIAN(A1:A10)': 4,
    '=SUMPRODUCT(A1:A10)': 11,
    '=COUNT(A1:A10)': 4,
    '=COUNTA(A1:A10)': 9,
    '=SMALL(A1:A10,1)': -2,
    '=LARGE(A1:A10,5)': '#NUM!',
    '=RANK.EQ(5,A1:A10)': 1,
    '=RANK.EQ(4,A1:A10)': '#N/A',
    '=MODE.SNGL(A1:A10)': 5,
    '=MODE.SNGL(A6:A8)': '#N/A',
    '=QUARTILE.INC(A1:A10,0)': -2,
    '=TRIMMEAN(A1:A10,0)': 2.75,
    '=AVERAGEA(A1:A10)': 12 / 9,
    '=MAXA(A7)': 0,
    '=PRODUCT(A2:A5)': 0,
    '=STDEV.S(A1:A2)': '#DIV/0!',
    '=CONCAT(A1:A5)': '3xTRUE',
    '=MAX((A1:A3,A6))': 5,
    '=MIN((A1,A6:A7))': 3,
    '=COUNTA((A1:A3,A6))': 4,
    '=SMALL((A1:A3,A6:A8),2)': 3,
    '=SUBTOTAL(9,(A1:A3,A6))': 8
  }, rows)
})

test('a subtotal leaves out other subtotals', () => {
  const rows = [['10'], ['20'], ['=SUBTOTAL(9,A1:A2)'], ['5'], ['=SUBTOTAL(9,A4:A4)'], ['=SUBTOTAL(9,A1:A5)']]
  check({
    '=A6': 35,
    '=SUBTOTAL(9,A1:A6)': 35,
    '=SUBTOTAL(3,A1:A6)': 3,
    '=SUBTOTAL(1,A1:A5)': 35 / 3,
    '=AGGREGATE(9,0,A1:A6)': 35,
    '=AGGREGATE(9,4,A1:A5)': 70,
    '=SUM(A1:A5)': 70,
    '=SUBTOTAL(12,A1:A5)': '#VALUE!'
  }, rows)
})

test('LOOKUP in a table', () => {
  const rows = [['1', 'a', '0.1'], ['3', 'b', '0.2'], ['5', '', '0.3']]
  check({
    '=LOOKUP(4,A1:C3)': 0.2,
    '=LOOKUP(4,A1:A3,B1:B3)': 'b',
    '=LOOKUP(9,A1:A3,B1:B3)&"x"': 'x',
    '=LOOKUP(0,A1:A3)': '#N/A',
    '=LOOKUP(2,1/(B1:B3<>""),A1:A3)': 3
  }, rows)
})

test('text functions', () => {
  check({
    '=MID("abc",2,0)': '',
    '=RIGHT("abc",2.5)': 'bc',
    '=REPT("ab",2.5)': 'abab',
    '=REPLACE("abc",0,1,"x")': '#VALUE!',
    '=SUBSTITUTE(105,"5","6")': '106',
    '=SUBSTITUTE("a-b-c","-","+",2)': 'a-b+c',
    '=SUBSTITUTE("a-b-c","-","+",0)': '#VALUE!',
    '=TEXT("Abc","0.00")': 'Abc',
    '=TEXT(1.005,"0.00")': '1.01',
    '=VALUE("(5)")': -5,
    '=VALUE("1,234.5")': 1234.5,
    '=VALUE("Abc")': '#VALUE!'
  })
})

test('dates and times', () => {
  check({
    '=EDATE(DATE(2024,1,31),1)=DATE(2024,2,29)': true,
    '=EDATE(DATE(2024,2,29),12)=DATE(2025,2,28)': true,
    '=WORKDAY(DATE(2026,1,5),-1)=DATE(2026,1,2)': true,
    '=WORKDAY(DATE(2026,1,5),-3,DATE(2026,1,1))=DATE(2025,12,30)': true,
    '=WORKDAY.INTL(DATE(2026,1,5),-1,11)=DATE(2026,1,3)': true,
    '=TIME(25,0,0)=TIME(1,0,0)': true,
    '=TIME(18,-1,0)=TIME(17,59,0)': true,
    '=WEEKNUM(DATE(2023,2,28),11)': 10,
    '=WEEKNUM(DATE(2025,12,31))': 53,
    '=ISOWEEKNUM(DATE(2027,8,15))': 32,
    '=DATEDIF(DATE(2024,2,29),DATE(2025,12,31),"MD")': 2,
    '=YEARFRAC(DATE(2023,2,28),DATE(2024,2,29))': 1
  })
})

test('the week number does not depend on the timezone', () => {
  const { execFileSync } = require('node:child_process')
  const script = 'const d = require(' +
    JSON.stringify(require.resolve('../src/sheet/formula/vendor/fast-formula-parser/formulas/functions/date.js')) + '); const out = []; for (let n = 45290; n < 45700; n++) out.push(d.ISOWEEKNUM({ value: n })); console.log(out.join())'
  const outs = ['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati'].map((TZ) => execFileSync(process.execPath, ['-e', script], { env: { ...process.env, TZ } }).toString())
  assert.equal(outs[1], outs[0])
  assert.equal(outs[2], outs[0])
})
