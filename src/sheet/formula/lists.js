// Functions over lists of numbers that may be long. formulajs passes such a
// list on as separate arguments, which fails once it is too long, and how long
// that is differs between devices. Its PERCENTRANK also took time by the
// square of the length. The answers are formulajs's.

const formulajs = require('@formulajs/formulajs')
const FormulaError = require('./vendor/fast-formula-parser/formulas/error')

const isNumber = (v) => typeof v === 'number'
const isEmpty = (v) => v === null || v === undefined
const down = (a, b) => b - a
const up = (a, b) => a - b

// All values of the arguments (values or lists) as one list. An error among
// them is the answer.
function valuesOf (args) {
  const list = args.flat()
  if (list.some((v) => v instanceof Error)) throw FormulaError.VALUE
  return list
}
function toNumber (v) {
  if (isEmpty(v)) return 0
  if (typeof v === 'boolean') return Number(v)
  if (v === '' || isNaN(v)) throw FormulaError.VALUE
  return parseFloat(v)
}
// Text that does not read as a number counts as 0, as in Excel's ...A functions.
const loosely = (v) => (typeof v === 'string' && (v === '' || isNaN(v)) ? 0 : toNumber(v))

const highest = (list) => (list.length ? list.reduce((a, b) => Math.max(a, b)) : 0)
const lowest = (list) => (list.length ? list.reduce((a, b) => Math.min(a, b)) : 0)
function mean (list, count) {
  let sum = 0
  for (const v of list) sum += v
  if (isNaN(sum / count)) throw FormulaError.NUM
  return sum / count
}

const MAX = (...args) => highest(valuesOf(args).filter(isNumber))
const MIN = (...args) => lowest(valuesOf(args).filter(isNumber))
const MAXA = (...args) => highest(valuesOf(args).map(loosely))
const MINA = (...args) => lowest(valuesOf(args).map(loosely))

function AVERAGE (...args) {
  const list = valuesOf(args).filter((v) => !isEmpty(v))
  if (!list.length) throw FormulaError.DIV0
  const numbers = list.filter(isNumber)
  return mean(numbers, numbers.length)
}
function AVERAGEA (...args) {
  const list = valuesOf(args).filter((v) => !isEmpty(v))
  if (!list.length) throw FormulaError.DIV0
  return mean(list.map((v) => (isNumber(v) ? v : v === true ? 1 : 0)), list.length)
}

function MEDIAN (...args) {
  const list = valuesOf(args).map((v) => (isEmpty(v) ? v : loosely(v))).sort(up)
  const half = list.length >> 1
  const m = list.length % 2 ? list[half] : (list[half - 1] + list[half]) / 2
  if (isNaN(m)) throw FormulaError.NUM
  return m
}

// One list inside another is a single argument to formulajs.
const LARGE = (list, k) => formulajs.LARGE([valuesOf([list])], k)

function RANK (average, number, list, order) {
  number = toNumber(number)
  list = valuesOf([list]).map(toNumber)
  let before = 0
  let same = 0
  for (const v of list) if (v === number) same++; else if (order ? v < number : v > number) before++
  if (!same) return 0
  return average ? (2 * before + same + 1) / 2 : before + 1
}

function PERCENTRANK (from, list, x, digits) {
  list = valuesOf([list]).map(toNumber).sort(up)
  if (!list.length) throw FormulaError.VALUE
  x = toNumber(x)
  const power = Math.pow(10, digits === undefined ? 3 : toNumber(digits))
  let next = 0 // the first value that is not below x
  while (next < list.length && list[next] < x) next++
  const all = list.length - 1 + 2 * from
  let result = 0
  if (list[next] === x) result = (next + from) / all
  else if (next > 0) {
    const below = list[next - 1]
    result = (list.indexOf(below) + from + (x - below) / (list[next] - below)) / all
  }
  return Math.floor(result * power) / power
}

const OWN = { 1: AVERAGE, 4: MAX, 5: MIN, 12: MEDIAN, 14: LARGE }
const SUBTOTAL = (code, list) => (OWN[code % 100] || ((v) => formulajs.SUBTOTAL(code, v)))(list)
const AGGREGATE = (code, options, list, k) => (OWN[code] ? OWN[code](...[list, k].slice(0, code < 14 ? 1 : 2)) : formulajs.AGGREGATE(code, options, list, k))

// formulajs counts down from the number one call inside another, which does
// not fit for a large one. Above 170 the answer is an error already.
function PERMUT (number, chosen) {
  if (Math.abs(number) > 1000 || Math.abs(chosen) > 1000) throw FormulaError.VALUE
  return formulajs.PERMUT(number, chosen)
}

module.exports = {
  MAX, MIN, MAXA, MINA, AVERAGEA, MEDIAN, LARGE, SUBTOTAL, AGGREGATE,
  'RANK.EQ': (...args) => RANK(false, ...args),
  'RANK.AVG': (...args) => RANK(true, ...args),
  'PERCENTRANK.INC': (...args) => PERCENTRANK(0, ...args),
  'PERCENTRANK.EXC': (...args) => PERCENTRANK(1, ...args),
  PERMUT
}
