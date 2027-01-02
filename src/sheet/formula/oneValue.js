// Whether a formula can only ever give one value, told from its text alone.
// Most formulas can, and those need not be worked out to know that they do
// not spill into the empty cells near them (index.js). When in doubt the
// answer is no.

const { FUNCTIONS } = require('./catalog')
const { LIFT } = require('./lift')
const { OLDER } = require('./older')

// Several values from any arguments, or a reference to a block.
const SEVERAL = new Set(['ANCHORARRAY', 'CHOOSECOLS', 'CHOOSEROWS', 'DROP', 'EXPAND', 'FILTER', 'FREQUENCY', 'GROWTH', 'HSTACK',
  'INDIRECT', 'LINEST', 'LOGEST', 'MINVERSE', 'MMULT', 'MODE.MULT', 'MUNIT', 'OFFSET', 'RANDARRAY', 'SEQUENCE', 'SORT', 'SORTBY',
  'TAKE', 'TEXTSPLIT', 'TOCOL', 'TOROW', 'TRANSPOSE', 'TREND', 'UNIQUE', 'VSTACK', 'WRAPCOLS', 'WRAPROWS'])
// One value when each argument is one value.
const EACH = new Set(['CHOOSE', 'IFS', 'SWITCH', 'ROW', 'COLUMN', 'N', 'T'])
// The others in the catalog: one value when the arguments that take a single
// value (LIFT) get one, whatever the rest are.
const KNOWN = new Set(FUNCTIONS.map((f) => f.name).filter((n) => !SEVERAL.has(n)).concat('TDIST'))

const TOKEN = new RegExp([
  '\\s+',
  '"(?:[^"]|"")*"', // text
  "(?:'(?:[^']|'')+'|[A-Za-z_][\\w.]*)!", // a tab's name before a reference
  '(?<range>(?:\\{[^{}"\';,]*\\.[^{}"\';,]*\\}|\\$?[A-Za-z]{1,3}\\$?\\d+|\\$?[A-Za-z]{1,3}(?=:)|\\$?\\d+(?=:)):(?:\\{[^{}"\';,]*\\.[^{}"\';,]*\\}|\\$?[A-Za-z]{1,3}\\$?\\d+|\\$?[A-Za-z]{1,3}|\\$?\\d+))(?![\\w.(])',
  '(?<cell>\\{(?:[\\w-]+\\|)?\\$?[\\w-]+\\.\\$?[\\w-]+\\}|\\$?[A-Za-z]{1,3}\\$?\\d+)(?![\\w.(#:])',
  '(?<call>[A-Za-z_][\\w.]*)\\(',
  '\\d+\\.?\\d*(?:[eE][+-]?\\d+)?(?![\\w.:])|\\.\\d+(?:[eE][+-]?\\d+)?(?![\\w.:])',
  '#(?:REF!|N/A|VALUE!|DIV/0!|NUM!|NULL!|NAME\\?)',
  '(?<name>[A-Za-z_][\\w.]*)(?![\\w.(#:!])',
  '[-+*/^&=<>%]',
  '(?<at>@)',
  '(?<mark>[(),])'
].join('|'), 'y')

// The one column (or row) a range is in, or null: {r1.c1}:{r2.c1}, A1:A9, A:A.
function lineOf (range) {
  const [a, b] = range.split(':').map((x) => (x[0] === '{' ? x.replace(/^\{(?:[\w-]+\|)?/, '').replace(/[$}]/g, '').split('.') : (/^([A-Za-z]*)(\d*)$/.exec(x.replace(/\$/g, '')) || []).slice(1).reverse()))
  if (!a || !b || a.length < 2 || b.length < 2) return null
  if (a[1] && a[1].toUpperCase() === b[1].toUpperCase()) return 'column'
  return a[0] && a[0] === b[0] ? 'row' : null
}

// raw: a formula as stored or as shown, with its '='. isOneCell(name): the
// named range is a single cell.
function givesOneValue (raw, isOneCell = () => false) {
  let at = 1
  let token = null
  let ok = true // still understood
  const next = () => {
    for (;;) {
      if (at >= raw.length) { token = null; return }
      TOKEN.lastIndex = at
      const m = TOKEN.exec(raw)
      if (!m) { ok = false; token = null; return }
      at = TOKEN.lastIndex
      token = m.groups
      token.text = m[0]
      if (m[0].trim()) return
    }
  }
  // An expression up to a comma, a closing bracket or the end: { one, only },
  // `only` being its single token or call.
  function expression () {
    let one = true
    let parts = 0
    let only = null
    while (token && !(token.mark && token.mark !== '(')) {
      let part = token
      if (token.at) {
        next()
        if (!token) { ok = false; break }
        if (token.call) { call(); part = { one: true } } else if (token.mark === '(') {
          next()
          expression()
          if (!token || token.mark !== ')') ok = false
          next()
          part = { one: true }
        } else if (token.range || token.cell || token.name || /!$/.test(token.text || '')) {
          if (/!$/.test(token.text || '')) { next(); if (!token || !(token.range || token.cell || token.name)) ok = false }
          next()
          part = { one: true }
        } else ok = false
      } else if (token.call) part = call()
      else if (token.mark) {
        next()
        const inside = expression()
        if (!token || token.mark !== ')') ok = false // a list of references, or no bracket
        part = { one: inside.one }
        next()
      } else {
        if (token.range || (token.name && !/^(TRUE|FALSE)$/i.test(token.name) && !isOneCell(token.name))) one = false
        next()
      }
      if (part.one === false) one = false
      if (!/!$/.test(part.text || '')) { parts++; only = part }
    }
    return { one, only: parts === 1 ? only : null }
  }
  function call () {
    const name = token.call.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, '')
    const args = []
    next()
    while (ok) {
      args.push(expression())
      if (!token) ok = false
      else if (token.mark === ')') break
      else next()
    }
    next()
    return { called: name, one: ok && oneFrom(name, args) }
  }
  next()
  const all = expression()
  return ok && !token && all.one
}

function oneFrom (name, args) {
  if (Object.hasOwn(OLDER, name)) name = OLDER[name][0]
  if (name === 'INDEX') return args.length > 2 && args.slice(1).every((a) => a.one && a.only && (/^[1-9]\d*$/.test(a.only.text) || /^X?MATCH$/.test(a.only.called)))
  if (name === 'XLOOKUP') {
    const lines = [1, 2].map((i) => args[i] && args[i].only && args[i].only.range && lineOf(args[i].only.range))
    if (!lines[0] || lines[0] !== lines[1]) return false
  }
  if (EACH.has(name)) return args.every((a) => a.one)
  return KNOWN.has(name) && (LIFT[name] || []).every((i) => !args[i] || args[i].one)
}

module.exports = { givesOneValue }
