// Thousands of small formulas: every case of function-corpus.js with each of
// its single values replaced in turn (0, a fraction, an empty cell, text...),
// operators between such values, functions over a range with mixed content,
// rounding and dates. The answers PearOffice and LibreOffice agree on are in
// variations.json, written by scripts/variation-expectations.js.

const { inputs, cases } = require('./function-corpus')
const { LIFT } = require('../../src/sheet/formula/lift')
const model = require('../../src/sheet/sheetModel')
const { evaluateSheet } = require('../../src/sheet/formula')
const { colToNum } = require('../../src/sheet/a1')

const cells = {
  ...inputs,
  BA1: '3', BA2: "'x", BA3: '=""', BA5: '5', BA6: "'7", BA7: '-2', BA8: '5',
  BB1: '1', BB2: '2', BB3: '3', BB4: '4', BB5: '5', BB6: '6', BB7: '7', BB8: '8',
  BC1: '10', BC2: '20', BC3: '=SUBTOTAL(9,BC1:BC2)', BC4: '5', BC5: '=SUBTOTAL(9,BC4:BC4)', BC6: '=SUM(BC1:BC2)',
  BD1: "'a", BD2: "'b", BD3: "'c", BE1: "'A", BE2: "'B", BE3: "'C",
  BF1: '1.005', BF2: '2.675', BF3: '1.1', BF4: '2.3', BF5: '0.285', BF6: '1234.5', BF7: '-1.005', BF8: '=0.1+0.2', BF9: '0', BF10: '=1/3'
}
const VALUES = ['0', '1', '-1', '2.5', '100', 'AZ99', '"Abc"', '""'] // AZ99 is empty
const RANGES = ['BA1:BA8', 'BB1:BB8', 'BC1:BC6', 'BD1:BD3', 'AZ1:AZ5', 'BA2', 'AZ99']
const DATES = ['DATE(2024,1,31)', 'DATE(2023,2,28)', 'DATE(2024,2,29)', 'DATE(2025,12,31)', 'DATE(2027,8,15)']
const numbers = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

// The arguments of a call, split at its own commas.
function argumentsOf (text) {
  const out = ['']
  let open = 0
  let quoted = false
  for (const ch of text) {
    if (ch === '"') quoted = !quoted
    if (!quoted && '({'.includes(ch)) open++
    if (!quoted && ')}'.includes(ch)) open--
    if (ch === ',' && !open && !quoted) out.push('')
    else out[out.length - 1] += ch
  }
  return out
}

function variations () {
  const out = []
  for (const [, f] of cases) {
    const m = /^=([A-Z][A-Z0-9.]*)\((.*)\)$/.exec(f)
    const args = m && LIFT[m[1]] && argumentsOf(m[2])
    if (!args) continue
    for (const p of LIFT[m[1]]) {
      if (p < args.length) for (const v of VALUES) out.push('=' + m[1] + '(' + args.map((a, i) => (i === p ? v : a.trim())).join(',') + ')')
    }
  }
  for (const a of VALUES) for (const b of [...VALUES, '"abc"']) for (const op of ['+', '-', '*', '/', '&', '=', '<>', '<', '>', '<=', '>=']) out.push('=' + a + op + b)
  for (const a of VALUES) for (const f of ['IF(#,1,2)', 'IF(#="",1,2)', 'NOT(#)', 'AND(#,TRUE)', '-#', '--#', '#%', 'IFERROR(#,7)', 'ISBLANK(#)', 'ISTEXT(#)', 'SUM(#,1)', 'LEN(#)']) out.push('=' + f.replace('#', a))
  for (const r of RANGES) {
    for (const f of ['SUM', 'AVERAGE', 'AVERAGEA', 'COUNT', 'COUNTA', 'COUNTBLANK', 'MAX', 'MAXA', 'MIN', 'MINA', 'MEDIAN', 'PRODUCT', 'STDEV.S', 'STDEV.P', 'STDEVA', 'STDEVPA',
      'VAR.S', 'VAR.P', 'VARA', 'VARPA', 'SKEW', 'SKEW.P', 'MODE.SNGL', 'CONCAT', 'SUMPRODUCT']) out.push('=' + f + '(' + r + ')')
    for (const f of ['LARGE', 'SMALL', 'QUARTILE.INC', 'QUARTILE.EXC', 'RANK.EQ', 'RANK.AVG']) for (const k of [0, 1, 2, 3, 4, 5]) out.push('=' + f + '(' + (f[0] === 'R' ? k + ',' + r : r + ',' + k) + ')')
    for (const f of ['PERCENTILE.INC', 'PERCENTILE.EXC', 'TRIMMEAN']) for (const k of [0, 0.1, 0.3, 0.5, 1]) out.push('=' + f + '(' + r + ',' + k + ')')
    for (const k of numbers(1, 11)) out.push('=SUBTOTAL(' + k + ',' + r + ')')
    for (const k of numbers(1, 13)) out.push('=AGGREGATE(' + k + ',0,' + r + ')', '=AGGREGATE(' + k + ',4,' + r + ')')
  }
  for (const n of numbers(1, 10)) {
    for (const f of ['ROUND', 'ROUNDUP', 'ROUNDDOWN', 'TRUNC']) for (const d of [0, 1, 2, 3, -1, -2]) out.push('=' + f + '(BF' + n + ',' + d + ')')
    for (const f of ['CEILING.MATH', 'FLOOR.MATH', 'MROUND']) for (const d of [0.05, 0.1, 0.01, 1, 5]) out.push('=' + f + '(BF' + n + ',' + d + ')')
    for (const d of ['0', '0.0', '0.00', '#,##0.00']) out.push('=TEXT(BF' + n + ',"' + d + '")')
    for (const d of [0, 1, 3, -1]) out.push('=FIXED(BF' + n + ',' + d + ')')
  }
  for (const v of ['1', '2.5', '"b"', '"B"', '9']) for (const g of ['BB1:BB3,BF1:BF3', 'BD1:BE3', 'BE1:BE3,BB1:BB3', 'BA1:BB3']) out.push('=LOOKUP(' + v + ',' + g + ')')
  for (const a of DATES) {
    for (const t of [1, 2, ...numbers(11, 17)]) out.push('=WEEKDAY(' + a + ',' + t + ')', '=WEEKNUM(' + a + ',' + t + ')')
    for (const m of [-13, -1, 0, 1, 1.9, 12]) out.push('=EDATE(' + a + ',' + m + ')', '=EOMONTH(' + a + ',' + m + ')')
    for (const d of [-20, -1, 0, 1, 20]) out.push('=WORKDAY(' + a + ',' + d + ')')
    for (const b of DATES) {
      for (const u of ['Y', 'M', 'D', 'YM', 'YD', 'MD']) out.push('=DATEDIF(' + a + ',' + b + ',"' + u + '")')
      for (const k of numbers(0, 4)) out.push('=YEARFRAC(' + a + ',' + b + ',' + k + ')')
    }
  }
  return [...new Set(out)]
}

// { formula: value | error text }, worked out in sheets of 1500 rows.
function runVariations (formulas) {
  const at = (a1) => { const m = /^([A-Z]+)(\d+)$/.exec(a1); return [Number(m[2]), colToNum(m[1])] }
  const out = {}
  const [, col] = at('BH1')
  for (let from = 0; from < formulas.length; from += 1500) {
    const part = formulas.slice(from, from + 1500)
    const doc = model.createDoc()
    model.importTabs(doc, {
      title: 'Variations',
      tabs: [{ name: 'Sheet1', cells: [...Object.entries(cells).map(([a1, v]) => [...at(a1), v]), ...part.map((f, i) => [i + 1, col, f])], widths: {} }]
    })
    const values = evaluateSheet(doc).get(model.tabIds(doc)[0])
    part.forEach((f, i) => { const v = values.get((i + 1) + ',' + col) || {}; out[f] = v.error || (v.value === undefined ? null : v.value) })
  }
  return out
}

const isError = (v) => typeof v === 'string' && /^(#|Err:)/.test(v)
// Any error equals any other: the programs name some differently.
function same (ours, theirs) {
  if (isError(ours) || isError(theirs)) return isError(ours) && isError(theirs)
  if (typeof ours === 'number' && typeof theirs === 'number') return Math.abs(ours - theirs) <= 1e-9 * Math.max(1, Math.abs(theirs))
  return (ours === null ? '' : ours) === (theirs === null ? '' : theirs)
}

module.exports = { cells, variations, runVariations, same }
