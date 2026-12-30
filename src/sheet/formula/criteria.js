// COUNTIF, SUMIFS and the other functions with a criterion (">5", "Ap*",
// "<>done"), by Excel's rules: case does not matter, * and ? are wildcards,
// > and < compare numbers with numbers and text with text.

const FormulaError = require('./vendor/fast-formula-parser/formulas/error')
const { FormulaHelpers: H } = require('./vendor/fast-formula-parser/formulas/helpers')
const { wildcard, hasWildcard } = require('./wildcard')
const { NUMBER, rowsLike, goThrough } = require('./kept')

const blank = (v) => v === null || v === undefined

// A function telling whether a cell's value fits the criterion.
function matcher (criterion) {
  if (blank(criterion)) criterion = 0 // an empty cell counts as 0
  if (criterion instanceof FormulaError) return (v) => v instanceof FormulaError && v.error === criterion.error
  let op = '='
  let want = criterion
  if (typeof criterion === 'string') {
    const m = /^(<>|<=|>=|<|>|=)?([^]*)$/.exec(criterion)
    op = m[1] || '='
    want = m[2]
    if (want === '') {
      if (m[1] === '=') return blank
      if (m[1] === '<>') return (v) => !blank(v)
      return m[1] ? () => false : (v) => blank(v) || v === ''
    }
    if (NUMBER.test(want.trim())) want = Number(want)
    else if (/^(true|false)$/i.test(want)) want = want.toUpperCase() === 'TRUE'
  }
  if (op === '=') return Object.assign(equals(want), hasWildcard(want) ? {} : { equals: want })
  if (op === '<>') { const eq = equals(want); return (v) => !eq(v) }
  const type = typeof want
  const key = type === 'string' ? (v) => v.toUpperCase() : (v) => v
  const b = key(want)
  if (op === '>') return (v) => typeof v === type && key(v) > b
  if (op === '>=') return (v) => typeof v === type && key(v) >= b
  if (op === '<') return (v) => typeof v === type && key(v) < b
  return (v) => typeof v === type && key(v) <= b
}

function equals (want) {
  if (typeof want === 'boolean') return (v) => v === want
  // Text that reads as the number counts too.
  if (typeof want === 'number') return (v) => typeof v === 'number' ? v === want : typeof v === 'string' && NUMBER.test(v.trim()) && Number(v) === want
  if (/^#[A-Z/0!?]+$/i.test(want)) return (v) => v instanceof FormulaError ? v.error === want.toUpperCase() : v === want
  if (hasWildcard(want)) { const w = wildcard(want); return (v) => typeof v === 'string' && w.test(v) }
  const up = want.toUpperCase()
  return (v) => typeof v === 'string' && v.length === want.length ? v === want || v.toUpperCase() === up : false
}

const value = (a) => (a && typeof a === 'object' && 'value' in a ? a.value : a)
const rows = (a) => { const v = value(a); return Array.isArray(v) ? v : [[v]] }
function single (a) {
  const v = value(a)
  return Array.isArray(v) ? v[0][0] : v
}

// Calls hit(row, col) for every position whose cells fit every criterion.
// pairs: range, criterion, range, criterion...
function eachHit (pairs, hit) {
  if (!pairs.length || pairs.length % 2) throw FormulaError.VALUE
  const tests = []
  for (let i = 0; i < pairs.length; i += 2) tests.push([rows(pairs[i]), matcher(single(pairs[i + 1]))])
  const row = (r) => {
    for (let c = 0; c < first[r].length; c++) {
      let ok = true
      for (let i = 0; ok && i < tests.length; i++) ok = tests[i][1](tests[i][0][r] && tests[i][0][r][c])
      if (ok) hit(r, c)
    }
  }
  const first = tests[0][0]
  for (const [block, test] of tests) {
    if (first[0].length > 1 || test.equals === undefined) continue
    const some = rowsLike(block, test.equals)
    if (some) return some.forEach((r) => { if (r < first.length) row(r) })
  }
  for (const [block] of tests) goThrough(block, block.length * block[0].length)
  for (let r = 0; r < first.length; r++) row(r)
}

// The numbers in `range` at those positions; an error there is the answer.
function eachNumber (range, pairs, add) {
  const from = rows(range)
  eachHit(pairs, (r, c) => {
    const v = from[r] && from[r][c]
    if (v instanceof FormulaError) throw v
    if (typeof v === 'number') add(v)
  })
}

function COUNTIF (range, criterion) { return COUNTIFS(range, criterion) }
function COUNTIFS (...pairs) {
  let n = 0
  eachHit(pairs, () => { n++ })
  return n
}
function SUMIFS (range, ...pairs) {
  let sum = 0
  eachNumber(range, pairs, (v) => { sum += v })
  return sum
}
function AVERAGEIFS (range, ...pairs) {
  let sum = 0
  let n = 0
  eachNumber(range, pairs, (v) => { sum += v; n++ })
  if (n === 0) throw FormulaError.DIV0
  return sum / n
}
function MAXIFS (range, ...pairs) {
  let max = null
  eachNumber(range, pairs, (v) => { if (max === null || v > max) max = v })
  return max === null ? 0 : max
}
function MINIFS (range, ...pairs) {
  let min = null
  eachNumber(range, pairs, (v) => { if (min === null || v < min) min = v })
  return min === null ? 0 : min
}

// These two get the context and unresolved references: the range they add up
// is as large as the range they test, wherever it was said to end.
function SUMIF (context, range, criterion, sumRange) {
  const [tested, added] = H.retrieveRanges(context, range, sumRange)
  return SUMIFS(added, tested, H.retrieveArg(context, criterion))
}
function AVERAGEIF (context, range, criterion, averageRange) {
  const [tested, added] = H.retrieveRanges(context, range, averageRange)
  return AVERAGEIFS(added, tested, H.retrieveArg(context, criterion))
}

module.exports = { matcher, criteriaFunctions: { COUNTIF, COUNTIFS, SUMIFS, AVERAGEIFS, MAXIFS, MINIFS, SUMIF, AVERAGEIF } }
