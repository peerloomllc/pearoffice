// Functions fast-formula-parser lists but ships as empty stubs (or gets
// wrong), filled from @formulajs/formulajs. Never take date functions from
// formulajs: they use the device's local timezone, so two people in different
// timezones would see different answers. See spikes/formula/RESULTS.md.

const formulajs = require('@formulajs/formulajs')
const FormulaError = require('./vendor/fast-formula-parser/formulas/error')
const { FormulaHelpers: H, Types } = require('./vendor/fast-formula-parser/formulas/helpers')
const { Infix } = require('./vendor/fast-formula-parser/formulas/operators')
const engineering = require('./vendor/fast-formula-parser/formulas/functions/engineering')
const { DistributionFunctions } = require('./vendor/fast-formula-parser/formulas/functions/distribution')
const { lists, ranges } = require('./lists')
const { rounding } = require('./rounding')
const { newerFunctions } = require('./newer')
const { arrayFunctions } = require('./arrays')
const { criteriaFunctions } = require('./criteria')
const { wildcard, hasWildcard } = require('./wildcard')
const { rowsLike, rowsAround, goThrough } = require('./kept')

// formulajs returns lists flat; the parser wants rows of cells.
function column (impl) {
  return (...args) => {
    const r = impl(...args)
    return Array.isArray(r) && !Array.isArray(r[0]) ? r.map((v) => [v]) : r
  }
}
function row (impl) {
  return (...args) => {
    const r = impl(...args)
    return Array.isArray(r) && !Array.isArray(r[0]) ? [r] : r
  }
}

// name -> formulajs implementation
const FILLS = {
  ...lists,
  UPPER: formulajs.UPPER,
  TEXTJOIN: formulajs.TEXTJOIN,
  PMT: formulajs.PMT,
  IPMT: formulajs.IPMT,
  PPMT: formulajs.PPMT,
  FV: formulajs.FV,
  PV: formulajs.PV,
  NPV: formulajs.NPV,
  NPER: formulajs.NPER,
  RATE: formulajs.RATE,
  IRR: formulajs.IRR,

  // Empty stubs upstream (found by test/fixtures/function-corpus.js,
  // 2026-10-04): every one of these returned #ERROR!.
  FREQUENCY: column(formulajs.FREQUENCY),
  PERMUTATIONA: formulajs.PERMUTATIONA,
  LINEST: row(formulajs.LINEST),
  TREND: column(formulajs.TREND),
  PEARSON: formulajs.PEARSON,
  RSQ: formulajs.RSQ,
  SLOPE: formulajs.SLOPE,
  STEYX: formulajs.STEYX,
  PROB: formulajs.PROB,
  'Z.TEST': formulajs.Z.TEST,

  // Wrong answers upstream: SEARCH was case-sensitive, TRIM kept inner
  // runs of spaces.
  TRIM: formulajs.TRIM,

  // Not in fast-formula-parser at all.
  COUNTBLANK: formulajs.COUNTBLANK,
  ISODD: formulajs.ISODD,
  SLN: formulajs.SLN,
  SYD: formulajs.SYD,
  DB: formulajs.DB,
  DDB: formulajs.DDB,
  EFFECT: formulajs.EFFECT,
  NOMINAL: formulajs.NOMINAL,
  CUMIPMT: formulajs.CUMIPMT,
  CUMPRINC: formulajs.CUMPRINC,
  MIRR: formulajs.MIRR
}

// --- functions written here ----------------------------------------------

// A block as one list.
function flat (a) {
  if (!Array.isArray(a)) return [a]
  if (a.length === 1 && Array.isArray(a[0])) return a[0]
  const out = []
  for (const r of a) if (Array.isArray(r)) for (const v of r) out.push(v); else out.push(r)
  return out
}
const flatNumbers = (a) => flat(a).filter((v) => typeof v === 'number')

// The parser hands CHOOSE a context first (it is one of its special cases).
function CHOOSE (context, index, ...values) {
  const i = Math.trunc(Number(unwrap(index)))
  if (!(i >= 1 && i <= values.length)) throw FormulaError.VALUE
  return unwrap(values[i - 1])
}

// Case-insensitive, with Excel's * ? ~ wildcards.
function SEARCH (find, within, start) {
  find = String(unwrap(find))
  within = String(unwrap(within))
  start = start === undefined || unwrap(start) === undefined ? 1 : Math.trunc(Number(unwrap(start)))
  if (!(start >= 1 && start <= within.length + 1)) throw FormulaError.VALUE
  const at = wildcard(find).search(within, start - 1)
  if (at === -1) throw FormulaError.VALUE
  return at + 1
}

// LOGEST as Excel does it: a straight line through ln(y). formulajs rounds
// its answer to 6 digits.
function LOGEST (knownY, knownX) {
  const y = flatNumbers(unwrap(knownY))
  const x = knownX === undefined ? y.map((_, i) => i + 1) : flatNumbers(unwrap(knownX))
  if (y.length !== x.length || y.length < 2 || y.some((v) => v <= 0)) throw FormulaError.NUM
  const ly = y.map(Math.log)
  const n = x.length
  const mx = x.reduce((a, b) => a + b, 0) / n
  const my = ly.reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (ly[i] - my); sxx += (x[i] - mx) * (x[i] - mx) }
  if (sxx === 0) throw FormulaError.DIV0
  const slope = sxy / sxx
  return [[Math.exp(slope), Math.exp(my - slope * mx)]]
}

// T.TEST: type 1 paired, 2 equal variance, 3 unequal variance (Welch).
// formulajs ignores the type.
function TTEST (a, b, tails, type) {
  const x = flatNumbers(unwrap(a))
  const y = flatNumbers(unwrap(b))
  tails = Math.trunc(Number(unwrap(tails)))
  type = Math.trunc(Number(unwrap(type)))
  if ((tails !== 1 && tails !== 2) || type < 1 || type > 3) throw FormulaError.NUM
  const mean = (v) => v.reduce((p, q) => p + q, 0) / v.length
  const svar = (v) => { const m = mean(v); return v.reduce((p, q) => p + (q - m) * (q - m), 0) / (v.length - 1) }
  let t, df
  if (type === 1) {
    if (x.length !== y.length) throw FormulaError.NA
    const d = x.map((v, i) => v - y[i])
    t = mean(d) / Math.sqrt(svar(d) / d.length)
    df = d.length - 1
  } else if (type === 2) {
    df = x.length + y.length - 2
    const sp = ((x.length - 1) * svar(x) + (y.length - 1) * svar(y)) / df
    t = (mean(x) - mean(y)) / Math.sqrt(sp * (1 / x.length + 1 / y.length))
  } else {
    const vx = svar(x) / x.length
    const vy = svar(y) / y.length
    t = (mean(x) - mean(y)) / Math.sqrt(vx + vy)
    df = (vx + vy) * (vx + vy) / (vx * vx / (x.length - 1) + vy * vy / (y.length - 1))
  }
  if (!isFinite(t) || !(df > 0)) throw FormulaError.DIV0
  const at = Math.abs(t)
  return tails === 1 ? formulajs.T.DIST.RT(at, df) : formulajs.T.DIST['2T'](at, df)
}

function squareMatrix (arg) {
  const m = unwrap(arg)
  const rows = Array.isArray(m) ? m.map((r) => [].concat(r)) : [[m]]
  if (!rows.length || rows.some((r) => r.length !== rows.length || r.some((v) => typeof v !== 'number'))) throw FormulaError.VALUE
  return rows.map((r) => r.slice())
}

// Determinant by elimination with partial pivoting. Upstream extended the
// rule of Sarrus past 3x3, which is wrong there.
function MDETERM (arg) {
  const a = squareMatrix(arg)
  const n = a.length
  let det = 1
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r
    if (a[p][c] === 0) return 0
    if (p !== c) { const t = a[p]; a[p] = a[c]; a[c] = t; det = -det }
    det *= a[c][c]
    for (let r = c + 1; r < n; r++) {
      const k = a[r][c] / a[c][c]
      for (let j = c; j < n; j++) a[r][j] -= k * a[c][j]
    }
  }
  return det
}

// Inverse by Gauss-Jordan elimination with partial pivoting.
function MINVERSE (arg) {
  const a = squareMatrix(arg)
  const n = a.length
  const inv = a.map((_, i) => a.map((__, j) => (i === j ? 1 : 0)))
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r
    if (a[p][c] === 0) throw FormulaError.NUM
    let t = a[p]; a[p] = a[c]; a[c] = t
    t = inv[p]; inv[p] = inv[c]; inv[c] = t
    const d = a[c][c]
    for (let j = 0; j < n; j++) { a[c][j] /= d; inv[c][j] /= d }
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const k = a[r][c]
      if (k === 0) continue
      for (let j = 0; j < n; j++) { a[r][j] -= k * a[c][j]; inv[r][j] -= k * inv[c][j] }
    }
  }
  return inv
}

// Complex numbers as Excel writes them: each part to 15 significant digits.
function excelNumber (x) {
  if (x === 0) return '0'
  return String(Number(x.toPrecision(15)))
}
function formatComplex (text) {
  if (typeof text !== 'string') return text
  const m = /^([+-]?[0-9.]+(?:e[+-]?\d+)?)?(?:([+-][0-9.]*(?:e[+-]?\d+)?)([ij]))?$/i.exec(text)
  if (!m || (!m[1] && !m[3])) return text
  const re = m[1] !== undefined ? Number(m[1]) : 0
  const imText = m[3] ? (m[2] === '+' || m[2] === '' ? '1' : m[2] === '-' ? '-1' : m[2]) : null
  const im = imText === null ? 0 : Number(imText)
  const unit = m[3] || 'i'
  const r = excelNumber(re)
  if (im === 0) return r
  const i = excelNumber(im)
  const iPart = (i === '1' ? '' : i === '-1' ? '-' : i) + unit
  if (re === 0) return iPart
  return r + (im > 0 ? '+' : '') + iPart
}
function complexOut (impl) {
  return (...args) => formatComplex(impl(...args))
}

const COMPLEX_RESULTS = ['COMPLEX', 'IMCONJUGATE', 'IMCOS', 'IMCOSH', 'IMCOT', 'IMCSC', 'IMCSCH', 'IMDIV', 'IMEXP', 'IMLN',
  'IMLOG10', 'IMLOG2', 'IMPOWER', 'IMPRODUCT', 'IMSEC', 'IMSECH', 'IMSIN', 'IMSINH', 'IMSQRT', 'IMSUB', 'IMSUM', 'IMTAN']

const ERRORS = new Set(['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A'])

function unwrap (arg) {
  return arg && typeof arg === 'object' && 'value' in arg ? arg.value : arg
}

// formulajs makes one list of a range by joining its rows again and again,
// which took time by the square of their number, so it gets the list.
function wrap (name, impl) {
  const list = (a) => { const v = unwrap(a); return Array.isArray(v) ? flat(v).slice() : v }
  return (...args) => checked(impl(...args.map(list)))
}
function checked (result) {
  if (result instanceof Error) {
    const code = ERRORS.has(result.message) ? result.message : '#VALUE!'
    throw new FormulaError(code)
  }
  return result
}

// Excel orders mixed values numbers < text < booleans, and compares text
// without regard to case. Uses code-unit order on upper-cased text, never
// localeCompare (which follows the device language). formulajs's MATCH uses
// localeCompare, so MATCH is implemented here.
function rank (v) {
  if (typeof v === 'number') return 0
  if (typeof v === 'string') return 1
  if (typeof v === 'boolean') return 2
  return 3
}

function compare (a, b) {
  const ra = rank(a)
  const rb = rank(b)
  if (ra !== rb) return ra - rb
  if (ra === 1) {
    const ua = a.toUpperCase()
    const ub = b.toUpperCase()
    return ua < ub ? -1 : ua > ub ? 1 : 0
  }
  return a < b ? -1 : a > b ? 1 : 0
}

const isBlock = (v) => Array.isArray(v) && Array.isArray(v[0])
const isColumn = (block) => isBlock(block) && block[0].length === 1

function MATCH (lookup, array, type) {
  lookup = unwrap(lookup)
  const block = unwrap(array)
  type = type === undefined ? 1 : Number(unwrap(type))
  const re = type === 0 && hasWildcard(lookup) ? wildcard(lookup) : null
  const rows = type === 0 && !re && isColumn(block) && rowsLike(block, lookup)
  if (rows) {
    const r = rows.find((r) => compare(block[r][0], lookup) === 0 && rank(block[r][0]) === rank(lookup))
    if (r === undefined) throw FormulaError.NA
    return r + 1
  }
  if (type === 0) {
    const list = flat(block)
    goThrough(block, list.length)
    for (let i = 0; i < list.length; i++) {
      const v = list[i]
      if (re ? typeof v === 'string' && re.test(v) : compare(v, lookup) === 0 && rank(v) === rank(lookup)) return i + 1
    }
    throw FormulaError.NA
  }
  // Approximate match on a sorted list: last position that does not pass the
  // lookup value (ascending for 1, descending for -1).
  const list = isColumn(block) ? block : flat(block)
  const { from, to } = type > 0 && list === block ? rowsAround(block, lookup) : { from: 0, to: list.length }
  goThrough(block, to - from)
  let found = -1
  for (let i = from; i < to; i++) {
    const v = list === block ? block[i][0] : list[i]
    if (v === null || v === undefined || rank(v) !== rank(lookup)) continue
    const c = compare(v, lookup)
    if (type > 0 ? c <= 0 : c >= 0) found = i
    else break
  }
  if (found === -1) throw FormulaError.NA
  return found + 1
}

// The last value that is not above the one looked for. A block without a
// result range is searched in its first column, or in its first row when it is
// wider than high, and answers from its last one.
function LOOKUP (lookup, vector, result) {
  const given = unwrap(vector)
  const block = isBlock(given) ? given : [[].concat(given)]
  const wide = block[0].length > block.length
  const at = MATCH(lookup, wide ? [block[0]] : isColumn(block) ? block : block.map((r) => [r[0]]), 1) - 1
  const from = result === undefined ? (wide ? block[block.length - 1] : block.map((r) => r[r.length - 1])) : flat(unwrap(result))
  if (at >= from.length) throw FormulaError.NA
  return from[at] === undefined ? null : from[at]
}

function SWITCH (...args) {
  const [value, ...rest] = args.map(unwrap)
  if (value instanceof FormulaError) throw value
  for (let i = 0; i + 1 < rest.length; i += 2) {
    if (rest[i] instanceof FormulaError) throw rest[i]
    if (Infix.compareOp(value, '=', rest[i], Array.isArray(value), Array.isArray(rest[i]))) return rest[i + 1]
  }
  if (rest.length % 2) return rest[rest.length - 1]
  throw FormulaError.NA
}

function SUBSTITUTE (text, old, fresh, nth) {
  text = H.accept(text, Types.STRING)
  old = H.accept(old, Types.STRING)
  fresh = H.accept(fresh, Types.STRING)
  const parts = old ? text.split(old) : [text]
  if (nth === undefined) return parts.join(fresh)
  nth = Math.trunc(H.accept(nth, Types.NUMBER))
  if (nth < 1) throw FormulaError.VALUE
  if (nth >= parts.length) return text
  return parts.slice(0, nth).join(old) + fresh + parts.slice(nth).join(old)
}

// The number a text shows: "1,234.5", "$5", "12%" or "(5)", which is -5.
const SHOWN = /^(\()?([+-])?[$€£¥]?\s*([+-])?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(e[+-]?\d+)?\s*(%)?(\))?$/i
function VALUE (text) {
  text = [H.accept(text)].flat(2)[0]
  if (typeof text === 'number' || text === null) return text || 0
  if (text instanceof FormulaError) throw text
  const m = typeof text === 'string' && SHOWN.exec(text.trim())
  if (!m || !m[1] !== !m[7] || (m[2] && m[3])) throw FormulaError.VALUE
  const n = Number(m[4].replace(/,/g, '') + (m[5] || '')) / (m[6] ? 100 : 1)
  return m[1] || (m[2] || m[3]) === '-' ? -n : n
}

// From before Excel 2010 (older.js): T.DIST.RT or T.DIST.2T, by its last argument.
function TDIST (x, degrees, tails) {
  degrees = Math.trunc(H.accept(degrees, Types.NUMBER))
  tails = Math.trunc(H.accept(tails, Types.NUMBER))
  if (tails !== 1 && tails !== 2) throw FormulaError.NUM
  return DistributionFunctions['T.DIST.2T'](x, { value: degrees }) / (tails === 1 ? 2 : 1)
}

function fillFunctions () {
  const out = { ...criteriaFunctions, ...rounding, MATCH, LOOKUP, SWITCH, SUBSTITUTE, VALUE, CHOOSE, SEARCH, SEARCHB: SEARCH, LOGEST, 'T.TEST': TTEST, TDIST, MDETERM, MINVERSE }
  for (const name of COMPLEX_RESULTS) out[name] = complexOut(engineering[name])
  Object.assign(out, newerFunctions(), arrayFunctions())
  for (const [name, impl] of Object.entries(FILLS)) {
    if (typeof impl !== 'function') throw new Error('formulajs has no ' + name)
    out[name] = wrap(name, impl)
  }
  for (const [name, impl] of Object.entries(ranges)) out[name] = (...args) => checked(impl(...args))
  return out
}

module.exports = { fillFunctions, FILLS }
