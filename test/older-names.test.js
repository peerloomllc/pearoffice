// Function names from before Excel 2010 (src/sheet/formula/older.js), as older
// workbooks have them. LibreOffice still has these functions: the expected
// values are its own.

const test = require('node:test')
const assert = require('node:assert/strict')
const model = require('../src/sheet/sheetModel')
const { evaluateSheet } = require('../src/sheet/formula')
const { givesOneValue } = require('../src/sheet/formula/oneValue')
const { OLDER } = require('../src/sheet/formula/older')

function work (formulas) {
  const doc = model.createDoc()
  const rows = [[1, 2], [2, 5], [4, 6], [4]]
  model.importTabs(doc, { title: 'Older', tabs: [{ name: 'S', widths: {}, cells: [...rows.flatMap((r, i) => r.map((v, c) => [i + 1, c + 1, String(v)])), ...formulas.map((f, i) => [10 + i * 5, 5, '=' + f])] }] })
  const values = evaluateSheet(doc).get(model.tabIds(doc)[0])
  const at = (r, c) => { const v = values.get(r + ',' + c); return v && (v.error || v.value) }
  return formulas.map((f, i) => ({ value: at(10 + i * 5, 5), below: at(11 + i * 5, 5) }))
}

const EXPECTED = {
  'BETADIST(0.5,2,3)': 0.6875,
  'BETAINV(0.5,2,3)': 0.38572756813239,
  'BINOMDIST(2,5,0.5,TRUE)': 0.5,
  'CHIDIST(3,2)': 0.22313016014843,
  'CHIINV(0.05,2)': 5.99146454710798,
  'CHITEST(A1:A3,B1:B3)': 0.226880159339024,
  'CONFIDENCE(0.05,1,50)': 0.277180764869936,
  'COVAR(A1:A3,B1:B3)': 1.88888888888889,
  'CRITBINOM(6,0.5,0.75)': 4,
  'EXPONDIST(1,1,TRUE)': 0.632120558828558,
  'FDIST(2,3,4)': 0.256387197528176,
  'FINV(0.05,3,4)': 6.59138211642558,
  'FTEST(A1:A3,B1:B3)': 0.7,
  'GAMMADIST(2,3,1,TRUE)': 0.323323583816937,
  'GAMMAINV(0.5,3,1)': 2.67406031372356,
  'HYPGEOMDIST(1,4,8,20)': 0.363261093911249,
  'LOGINV(0.5,1,2)': 2.71828182845905,
  'LOGNORMDIST(2,1,2)': 0.439031009747689,
  'MODE(A1:A4)': 4,
  'NEGBINOMDIST(3,2,0.5)': 0.125,
  'NORMDIST(1,0,1,TRUE)': 0.841344746068543,
  'NORMINV(0.5,0,1)': 0,
  'NORMSDIST(1)': 0.841344746068543,
  'NORMSINV(0.9)': 1.2815515655446,
  'PERCENTILE(A1:A3,0.5)': 2,
  'PERCENTRANK(A1:A3,2)': 0.5,
  'POISSON(2,3,TRUE)': 0.423190081126844,
  'QUARTILE(A1:A3,1)': 1.5,
  'RANK(2,A1:A3)': 2,
  'STDEVP(A1:A3)': 1.24721912892465,
  'TDIST(1,10,2)': 0.340893132302061,
  'TINV(0.05,10)': 2.22813885198628,
  'TTEST(A1:A3,B1:B3,2,2)': 0.250815359768446,
  'VARP(A1:A3)': 1.55555555555556,
  'WEIBULL(1,2,3,TRUE)': 0.10516068318563,
  'ZTEST(A1:A3,2)': 0.352728493055637
}

test('every older name gives what it gave', () => {
  const formulas = Object.keys(EXPECTED)
  const names = new Set(formulas.map((f) => f.split('(')[0]))
  assert.deepEqual([...Object.keys(OLDER), 'TDIST'].filter((n) => !names.has(n)), [], 'each has a case')
  work(formulas).forEach(({ value }, i) => {
    const want = EXPECTED[formulas[i]]
    assert.ok(typeof value === 'number' && Math.abs(value - want) <= 1e-9 * Math.max(1, Math.abs(want)), formulas[i] + ' gave ' + value + ', expected ' + want)
  })
})

test('with a range, errors and wrong arguments as the newer ones', () => {
  const [each, tails, negative, twice, error, few, lower, other] = work(['NORMSDIST(A1:A2)', 'TDIST(1,10,3)', 'TDIST(-1,10,1)', 'TDIST(A1:A2,10,1)', 'STDEVP(A1:A3,1/0)', 'NORMDIST(1,0,0,TRUE)', 'quartile(A1:A3,1)', 'NORMSDISTX(1)'])
  assert.ok(Math.abs(each.value - 0.841344746068543) < 1e-9 && Math.abs(each.below - 0.977249868051821) < 1e-9)
  assert.deepEqual([tails.value, negative.value, error.value, few.value, lower.value, other.value], ['#NUM!', '#NUM!', '#DIV/0!', '#NUM!', 1.5, '#NAME?'])
  assert.ok(typeof twice.below === 'number')
  assert.equal(givesOneValue('=NORMDIST(A1,0,1,TRUE)'), true)
  assert.equal(givesOneValue('=TDIST(A1,10,2)'), true)
  assert.equal(givesOneValue('=NORMSDIST(A1:A2)'), false)
})
