// Functions over lists of numbers that may be long. formulajs passes such a
// list on as separate arguments, which fails once it is too long, and how long
// that is differs between devices. Its PERCENTRANK also took time by the
// square of the length. The answers are formulajs's.

const formulajs = require('@formulajs/formulajs')
const FormulaError = require('./vendor/fast-formula-parser/formulas/error')
const Collection = require('./vendor/fast-formula-parser/grammar/type/collection')

const isNumber = (v) => typeof v === 'number'
// A value, a range or ranges in brackets, (A1:A3,C1:C3), as one list.
const flat = (v) => [v instanceof Collection ? v.data : v].flat(3)
const isEmpty = (v) => v === null || v === undefined
const down = (a, b) => b - a
const up = (a, b) => a - b

// All values of the arguments (values or lists) as one list. An error among
// them is the answer.
function valuesOf (args) {
  const list = args.flatMap(flat)
  if (list.some((v) => v instanceof Error)) throw FormulaError.VALUE
  return list
}
function toNumber (v) {
  if (isEmpty(v)) return 0
  if (typeof v === 'boolean') return Number(v)
  if (v === '' || isNaN(v)) throw FormulaError.VALUE
  return parseFloat(v)
}

// Excel counts only the numbers in a range: text (also text that reads as a
// number), TRUE and FALSE are left out. In its ...A functions they count, as
// 0 or 1. What is typed into the formula itself counts in both.
const inRange = (a) => a.isRangeRef || a.isCellRef || a.isArray || a.value instanceof Collection
const listed = (a, pick) => (a && typeof a === 'object' && inRange(a) ? pick(flat(a.value)) : [toNumber(a && typeof a === 'object' ? a.value : a)])
const onlyNumbers = (v) => v.filter(isNumber)
const everyValue = (v) => v.filter((x) => !isEmpty(x)).map((x) => (isNumber(x) ? x : x === true ? 1 : 0))
// A function over all its arguments as one list, with an error for a list
// that is too short for it.
const over = (pick, impl, least = 0, error = 'DIV0') => (...args) => {
  const list = args.flatMap((a) => listed(a, pick))
  if (list.length < least) throw FormulaError[error]
  return impl(list)
}
// A function whose first argument is the list.
const first = (impl) => (a, ...rest) => {
  const list = listed(a, onlyNumbers)
  if (!list.length) throw FormulaError.NUM
  return impl(list, ...rest.map((x) => toNumber(x && typeof x === 'object' ? x.value : x)))
}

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
const COUNTA = (...args) => args.reduce((n, a) => n + flat(a.value).filter((v) => !isEmpty(v)).length, 0)

function median (list) {
  list.sort(up)
  const half = list.length >> 1
  return list.length % 2 ? list[half] : (list[half - 1] + list[half]) / 2
}
function most (list) { // the most common ones
  if (new Set(list).size === list.length) throw FormulaError.NA
  return formulajs.MODE.MULT(list)
}

function kth (list, k, order) {
  const v = list.sort(order)[Math.ceil(k) - 1]
  if (v === undefined) throw FormulaError.NUM
  return v
}
const LARGE = (list, k) => kth(list, k, down)
const SMALL = (list, k) => kth(list, k, up)

function PERCENTILE (list, k) {
  if (!(k >= 0 && k <= 1)) throw FormulaError.NUM
  return formulajs.PERCENTILE.INC(list, k)
}
const QUARTILE = (list, quart) => PERCENTILE(list, Math.trunc(quart) / 4)

// The mean without that part of the values, half of it from each end.
function TRIMMEAN (list, part) {
  if (!(part >= 0 && part < 1)) throw FormulaError.NUM
  const cut = Math.floor(list.length * part / 2)
  const rest = list.sort(up).slice(cut, list.length - cut)
  return mean(rest, rest.length)
}

function RANK (average, number, list, order) {
  number = toNumber(number.value)
  order = order && toNumber(order.value)
  list = listed(list, onlyNumbers)
  let before = 0
  let same = 0
  for (const v of list) if (v === number) same++; else if (order ? v < number : v > number) before++
  if (!same) throw FormulaError.NA
  return average ? (2 * before + same + 1) / 2 : before + 1
}

function PERCENTRANK (from, list, x, digits) {
  list.sort(up)
  const power = Math.pow(10, digits === undefined ? 3 : digits)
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

// formulajs counts down from the number one call inside another, which does
// not fit for a large one. Above 170 the answer is an error already.
function PERMUT (number, chosen) {
  if (Math.abs(number) > 1000 || Math.abs(chosen) > 1000) throw FormulaError.VALUE
  return formulajs.PERMUT(number, chosen)
}

// These get the parser's arguments, to tell a range from a value.
const ranges = {
  COUNTA,
  MAXA: over(everyValue, highest),
  MINA: over(everyValue, lowest),
  AVERAGEA: over(everyValue, (list) => mean(list, list.length), 1),
  STDEVA: over(everyValue, formulajs.STDEV.S, 2),
  STDEVPA: over(everyValue, formulajs.STDEV.P, 1),
  VARA: over(everyValue, formulajs.VAR.S, 2),
  VARPA: over(everyValue, formulajs.VAR.P, 1),
  STDEV: over(onlyNumbers, formulajs.STDEV.S, 2),
  'STDEV.S': over(onlyNumbers, formulajs.STDEV.S, 2),
  'STDEV.P': over(onlyNumbers, formulajs.STDEV.P, 1),
  VAR: over(onlyNumbers, formulajs.VAR.S, 2),
  'VAR.S': over(onlyNumbers, formulajs.VAR.S, 2),
  'VAR.P': over(onlyNumbers, formulajs.VAR.P, 1),
  SKEW: over(onlyNumbers, formulajs.SKEW, 3),
  'SKEW.P': over(onlyNumbers, formulajs.SKEW.P, 3),
  MEDIAN: over(onlyNumbers, median, 1, 'NUM'),
  'MODE.SNGL': over(onlyNumbers, (list) => most(list).sort(up)[0]),
  'MODE.MULT': over(onlyNumbers, (list) => most(list).map((v) => [v])),
  LARGE: first(LARGE),
  SMALL: first(SMALL),
  'PERCENTILE.INC': first(PERCENTILE),
  'PERCENTILE.EXC': first(formulajs.PERCENTILE.EXC),
  'QUARTILE.INC': first(QUARTILE),
  'QUARTILE.EXC': first((list, quart) => formulajs.QUARTILE.EXC(list, Math.trunc(quart))),
  TRIMMEAN: first(TRIMMEAN),
  'PERCENTRANK.INC': first((...args) => PERCENTRANK(0, ...args)),
  'PERCENTRANK.EXC': first((...args) => PERCENTRANK(1, ...args)),
  'RANK.EQ': (...args) => RANK(false, ...args),
  'RANK.AVG': (...args) => RANK(true, ...args)
}

module.exports = { lists: { MAX, MIN, PERMUT }, ranges }
