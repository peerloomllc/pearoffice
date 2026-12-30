// The steps a function call takes (limits.js), told from its arguments before
// it runs. A step is about what reading one cell takes.

const { MAX_TEXT, Stopped } = require('./limits')

const CALL = 20 // a call by itself

const valueOf = (a) => (a && typeof a === 'object' && 'value' in a ? a.value : a)
// Argument i as a number that says how far the function counts.
function count (args, i) {
  let v = valueOf(args[i])
  while (Array.isArray(v)) v = v[0]
  const n = Math.abs(Number(v))
  return n > 0 ? n : 0 // not NaN
}
const cells = (v) => (Array.isArray(v) ? v.length * (Array.isArray(v[0]) ? v[0].length : 1) : 1)
const textOf = (a) => { const v = valueOf(a); return typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v) }

// A text this long is about to be made.
function text (length) {
  if (!(length <= MAX_TEXT)) throw new Stopped('text')
  return length / 4
}
// The texts in the arguments put together, each followed by `more`.
function together (args, more) {
  let length = 0
  const add = (v) => { if (Array.isArray(v)) v.forEach(add); else length += (typeof v === 'string' ? v.length : 20) + more }
  for (const a of args) add(valueOf(a))
  return length
}

// Functions whose work grows with a number they are given.
const digits = (i) => (args) => 4 * count(args, i)
const terms = (i) => (args) => count(args, i)
const square = (args) => { const n = cells(valueOf(args[0])); return n * Math.sqrt(n) }

const COSTS = {
  BESSELI: terms(1), BESSELJ: terms(1), BESSELK: terms(1), BESSELY: terms(1),
  BASE: digits(2), DOLLAR: digits(1), FIXED: digits(1),
  BIN2HEX: digits(1), BIN2OCT: digits(1), DEC2BIN: digits(1), DEC2HEX: digits(1), DEC2OCT: digits(1),
  HEX2BIN: digits(1), HEX2OCT: digits(1), OCT2BIN: digits(1), OCT2HEX: digits(1),
  'BINOM.INV': (args) => 8 * count(args, 0),
  'BINOM.DIST.RANGE': (args) => 20 * count(args, 3),
  'POISSON.DIST': (args) => 5 * count(args, 0),
  'NEGBINOM.DIST': (args) => 20 * count(args, 0),
  CUMIPMT: (args) => 6 * count(args, 4),
  CUMPRINC: (args) => 6 * count(args, 4),
  DB: terms(3), DDB: terms(3),
  NETWORKDAYS: (args) => 4 * Math.abs(count(args, 1) - count(args, 0)) + 20 * cells(valueOf(args[2])),
  'NETWORKDAYS.INTL': (args) => 4 * Math.abs(count(args, 1) - count(args, 0)) + 20 * cells(valueOf(args[3])),
  WORKDAY: (args) => 8 * count(args, 1) + 20 * cells(valueOf(args[2])),
  'WORKDAY.INTL': (args) => 8 * count(args, 1) + 20 * cells(valueOf(args[3])),
  MUNIT: (args) => 10 * count(args, 0) * count(args, 0),
  MMULT: (args) => cells(valueOf(args[0])) * cells((valueOf(args[1]) || [])[0]) / 8,
  MDETERM: (args) => square(args) / 16,
  MINVERSE: (args) => square(args) / 4,
  FREQUENCY: (args) => cells(valueOf(args[0])) * cells(valueOf(args[1])) / 8,
  REPT: (args) => text(textOf(args[0]).length * count(args, 1)),
  CONCAT: (args) => text(together(args, 0)),
  TEXTJOIN: (args) => text(together(args.slice(2), textOf(args[0]).length)),
  SUBSTITUTE: (args) => {
    const [all, old, fresh] = args.map(textOf)
    return old ? text(all.length + (all.split(old).length - 1) * fresh.length) : 0
  }
}

// These try one answer after another.
const SEARCHING = new Set(['RATE', 'BETA.INV', 'CHISQ.INV', 'CHISQ.INV.RT', 'F.INV', 'F.INV.RT', 'GAMMA.INV', 'T.INV', 'T.INV.2T'])

// Every value it is given counts as one step, except in a range: those were
// counted when it was read (index.js). Text counts by its length.
function costOf (name, args) {
  let steps = CALL
  for (const a of args) {
    if (!a || a.isRangeRef) continue
    const v = a.value
    if (Array.isArray(v)) steps += cells(v)
    else if (typeof v === 'string') steps += v.length / 16
  }
  if (name in COSTS) steps += COSTS[name](args)
  else if (SEARCHING.has(name)) steps += 100
  return Math.ceil(steps)
}

module.exports = { costOf }
