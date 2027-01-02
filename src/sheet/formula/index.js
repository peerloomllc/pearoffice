// Formula evaluation over a sheet. A pure function of the merged cells: no
// clock reads except the volatile functions (NOW, TODAY, RAND, RANDBETWEEN),
// which are device-local by design.
//
// evaluateSheet(doc) computes every non-empty cell on every tab with one
// shared memo, so cross-tab references resolve once. Cells are evaluated on
// demand with cycle detection, so the result never depends on visiting order.

const FormulaParser = require('./vendor/fast-formula-parser')
const FormulaError = require('./vendor/fast-formula-parser/formulas/error')
const Collection = require('./vendor/fast-formula-parser/grammar/type/collection')
const { installDeterministicMath } = require('./detmath')
const { installPreciseStatistics } = require('./precise')
const { fillFunctions } = require('./fills')
const { OWN_CELL, FIRST_ERROR, firstError, passErrors } = require('./errors')
const { makeRef } = require('./newer')
const { LIFT } = require('./lift')
const { keep } = require('./kept')
const { givesOneValue } = require('./oneValue')
const { LIMIT, Stopped, newMeter, metered, spend } = require('./limits')
const refs = require('../refs')
const model = require('../sheetModel')

installDeterministicMath()
installPreciseStatistics()

const CIRCULAR = '#CIRCULAR!'
const VOLATILE = /\b(NOW|TODAY|RAND|RANDBETWEEN|RANDARRAY)\s*\(/i
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i

const ERROR_LITERALS = {
  '#NULL!': FormulaError.NULL,
  '#DIV/0!': FormulaError.DIV0,
  '#VALUE!': FormulaError.VALUE,
  '#REF!': FormulaError.REF,
  '#NAME?': FormulaError.NAME,
  '#NUM!': FormulaError.NUM,
  '#N/A': FormulaError.NA
}

// What a typed, non-formula cell means.
function literal (raw) {
  if (raw === undefined || raw === null || raw === '') return null
  if (raw[0] === "'") return raw.slice(1) // leading apostrophe forces text
  const t = raw.trim()
  if (NUMBER.test(t)) return Number(t)
  const up = t.toUpperCase()
  if (up === 'TRUE') return true
  if (up === 'FALSE') return false
  if (Object.hasOwn(ERROR_LITERALS, up)) return ERROR_LITERALS[up]
  return raw
}

function errorCode (err) {
  // The parser wraps an error thrown inside a function (a #REF! from a
  // deleted range, say) as #ERROR! with the real one as its details.
  if (err instanceof FormulaError && err.error === '#ERROR!' && err.details instanceof FormulaError) return err.details.error
  if (err instanceof FormulaError) return err.error
  if (err && typeof err.error === 'string') return err.error
  return '#ERROR!'
}

// Spilling (proposals/2026-10-04-spilling-formulas.md). A formula whose
// result is an array of more than one value is an anchor; its values fill the
// block below and to the right, unless:
//   1. a cell in the block, other than the anchor, has something typed in it;
//   2. an earlier anchor in reading order already spills over part of it;
//   3. the block goes past the tab's last row or column;
//   4. the block is larger than MAX_SPILL cells.
// A blocked anchor shows #SPILL!. These depend only on the merged cells.
const SPILL = '#SPILL!'
const LIMITED = new FormulaError(LIMIT) // see limits.js
const CIRCLE = new FormulaError(CIRCULAR)
const MAX_SPILL = 100000

// Thrown to stop evaluating a formula only to see whether it spills, when that
// formula turns out to depend on a cell that is itself still being evaluated.
// The candidate is then treated as unknown (see `skipped`).
class ProbeAbort extends Error {
  constructor (cell) { super(); this.cell = cell } // the one in progress, if known
}

// Formulas are worked out inside one another, and how deep that can go before
// the program's stack is full differs between devices. So the depth is
// counted: CELL_DEPTH for each formula being worked out, plus LEVEL_DEPTH for
// each bracket level in it (measured: a computer and a phone have room for
// about 1000). Where the next formula would go past MAX_DEPTH, the work is
// put off (TooDeep) until that formula has been worked out from an empty stack
// (`settle`), so a chain of cells may have any length. One formula with more
// than 64 levels of its own, Excel's limit too, is stopped.
const CELL_DEPTH = 4
const LEVEL_DEPTH = 8
const MAX_DEPTH = CELL_DEPTH + 64 * LEVEL_DEPTH
const depthOf = (text) => CELL_DEPTH + levels(text) * LEVEL_DEPTH
class TooDeep extends Error {
  constructor (tab, row, col, place) {
    super('too deep')
    Object.assign(this, { tab, row, col, place, visiting: [], deciding: [], aborts: new Set() })
  }
}

// How many brackets are open at once, at most, outside text in quotes.
function levels (text) {
  let open = 0
  let most = 0
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    if (ch === 34) quoted = !quoted // "
    else if (quoted) continue
    else if (ch === 40) { if (++open > most) most = open } else if (ch === 41) open-- // ( )
  }
  return most
}

// Reading a formula takes longer the longer it is, more than in proportion.
// The longest there can be is about 50,000 characters (Excel's is 8,192).
const readingCost = (text) => Math.ceil(text.length * (1 + text.length / 100))

// These get a kept block itself (kept.js) and count the steps they take in it.
const LOOKUPS = new Set(['COUNTIF', 'COUNTIFS', 'SUMIF', 'SUMIFS', 'AVERAGEIF', 'AVERAGEIFS', 'MAXIFS', 'MINIFS',
  'VLOOKUP', 'HLOOKUP', 'MATCH', 'XLOOKUP', 'XMATCH'])
// These get it too: they only read it. The others may change what they are
// given, so they get a copy.
const READ_ONLY = new Set([...LOOKUPS, 'SUM', 'AVERAGE', 'COUNT', 'COUNTA'])
const MAX_KEPT_CELLS = 2000000 // in the ranges kept for the next formula

// What SUBTOTAL and AGGREGATE do, by number.
const TOTALS = [null, 'AVERAGE', 'COUNT', 'COUNTA', 'MAX', 'MIN', 'PRODUCT', 'STDEV.S', 'STDEV.P', 'SUM', 'VAR.S', 'VAR.P', 'MEDIAN',
  'MODE.SNGL', 'LARGE', 'SMALL', 'PERCENTILE.INC', 'QUARTILE.INC', 'PERCENTILE.EXC', 'QUARTILE.EXC']
const isTotal = (raw) => typeof raw === 'string' && raw[0] === '=' && /\b(SUBTOTAL|AGGREGATE)\s*\(/i.test(raw.replace(/"[^"]*"/g, ''))

const readingOrder = (a, b) => a.row - b.row || a.col - b.col
const width = (block) => block.reduce((n, line) => (line.length > n ? line.length : n), 0)

// `A2#` (the whole spill from A2, proposals/2026-10-04-spill-reference.md)
// is Excel's ANCHORARRAY(A2). Rewritten before parsing, outside text in quotes.
const SPILL_REF = /((?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?(\$?[A-Za-z]{1,3}\$?\d+)#/g
function spillRefs (text) {
  if (text.indexOf('#') === -1) return text
  return text.split(/("(?:[^"]|"")*")/).map((part, i) => (i % 2 ? part : part.replace(SPILL_REF, (m, sheet, cell) => 'ANCHORARRAY(' + (sheet || '') + cell + ')'))).join('')
}

function isBlock (v) {
  return Array.isArray(v) && Array.isArray(v[0])
}

function evaluateSheet (doc) {
  const tabs = model.tabsContext(doc)
  const index = refs.indexTabs(tabs)
  const memo = new Map() // tab id -> [row][col] -> value as formulas see it
  const results = new Map() // formula cell key -> its raw result (value or block)
  const spills = new Map() // anchor key -> { rows, cols } | { blocked } | null
  const visiting = new Map() // formula cell key -> depth, while it is evaluated
  const deciding = new Set() // anchor keys whose spill is being worked out
  const skipped = new Map() // anchor key -> cell keys looked up while it was in progress
  const probes = [] // depth at which each active probe started
  const evaluating = [] // formula cell keys, innermost last
  const links = new Map() // formula cell key -> the address its HYPERLINK gave
  const meter = newMeter()
  const stopped = new Map() // formula cell key -> why it was stopped: { kind, cell }
  let depth = 0
  let stack = 0 // depth counted as for MAX_DEPTH
  let base = null // what `settle` is working out: { depth, probes, aborts }

  const keyOf = (tab, row, col) => tab.id + '|' + row + ',' + col
  const memoRow = (tabId, row) => {
    let rows = memo.get(tabId)
    if (!rows) memo.set(tabId, rows = [])
    return rows[row] || (rows[row] = [])
  }

  function rawAt (tab, row, col) {
    const rowId = tab.rows[row - 1]
    const colId = tab.cols[col - 1]
    if (!rowId || !colId) return undefined
    return doc.getMap('tab:' + tab.id).get('cells').get(rowId + ':' + colId)
  }

  const isFormula = (raw) => typeof raw === 'string' && raw[0] === '='
  const hasInput = (raw) => raw !== undefined && raw !== null && raw !== ''

  // The sheet's named ranges, upper-cased name -> { tab, r1, c1, r2, c2 }.
  let names = null
  const namesOf = () => {
    if (!names) names = new Map(model.getNames(doc).map((n) => [n.name.toUpperCase(), n]))
    return names
  }

  // A name nobody defined gives one error.
  const isOneCell = (name) => { const n = namesOf().get(name.toUpperCase()); return !n || (!n.r1 || !n.tab || (n.r1 === n.r2 && n.c1 === n.c2)) }

  // Row ids hidden in each tab (hidden:<tabId>).
  const hiddenByTab = new Map()
  const hiddenRowsOf = (tab) => {
    if (!hiddenByTab.has(tab.id)) {
      const set = new Set()
      for (const [id, v] of doc.getMap('hidden:' + tab.id).entries()) if (v === true) set.add(id)
      hiddenByTab.set(tab.id, set)
    }
    return hiddenByTab.get(tab.id)
  }

  // Each tab's cells that are a subtotal: row -> its columns.
  const totalsByTab = new Map()
  const totalsOf = (tab) => {
    if (!totalsByTab.has(tab.id)) {
      const rows = new Map()
      for (const [key, raw] of doc.getMap('tab:' + tab.id).get('cells').entries()) {
        if (!isTotal(raw)) continue
        const [rowId, colId] = key.split(':')
        const row = tab.rowIndex.get(rowId)
        rows.set(row, (rows.get(row) || new Set()).add(tab.colIndex.get(colId)))
      }
      totalsByTab.set(tab.id, rows)
    }
    return totalsByTab.get(tab.id)
  }

  const mergesByTab = new Map()
  const mergesOf = (tab) => {
    if (!mergesByTab.has(tab.id)) mergesByTab.set(tab.id, model.getMerges(doc, tab.id))
    return mergesByTab.get(tab.id)
  }

  // Each tab's formula cells that can spill, by column. One is taken out once
  // it is known how it spills, or that it does not.
  const openByTab = new Map() // tab id -> col -> { col, rows, done }
  function openColumns (tab) {
    if (openByTab.has(tab.id)) return openByTab.get(tab.id)
    const byCol = new Map()
    for (const [key, raw] of doc.getMap('tab:' + tab.id).get('cells').entries()) {
      if (!isFormula(raw) || givesOneValue(raw, isOneCell)) continue
      const [rowId, colId] = key.split(':')
      const row = tab.rowIndex.get(rowId)
      const col = tab.colIndex.get(colId)
      if (row === undefined || col === undefined) continue
      if (!byCol.has(col)) byCol.set(col, { col, rows: [], done: 0 })
      byCol.get(col).rows.push(row)
    }
    const sorted = new Map([...byCol].sort((a, b) => a[0] - b[0]))
    for (const c of sorted.values()) c.rows.sort((a, b) => a - b)
    openByTab.set(tab.id, sorted)
    return sorted
  }
  const isOpen = (key) => !results.has(key) || (isBlock(results.get(key)) && !spills.has(key))
  function noLongerOpen (tab, col) {
    const c = openByTab.has(tab.id) && openByTab.get(tab.id).get(col)
    if (c) c.done++
  }
  // Those in rows up to `row` and columns up to `col`, in reading order.
  function openCells (tab, row, col) {
    const out = []
    let columns = 0
    for (const c of openColumns(tab).values()) {
      if (c.col > col) break
      if (c.done * 2 > c.rows.length) { c.rows = c.rows.filter((r) => isOpen(keyOf(tab, r, c.col))); c.done = 0 }
      const before = out.length
      for (const r of c.rows) {
        if (r > row) break
        if (isOpen(keyOf(tab, r, c.col))) out.push({ row: r, col: c.col })
      }
      if (out.length > before) columns++
    }
    return columns > 1 ? out.sort(readingOrder) : out
  }

  // The cells each spill fills: tab id -> [row][col] -> its anchor.
  const filled = new Map()
  const filledBy = (tab, row, col) => { const rows = filled.get(tab.id); return rows && rows[row] && rows[row][col] }
  function fill (tab, anchor, rows, cols) {
    if (!filled.has(tab.id)) filled.set(tab.id, [])
    const all = filled.get(tab.id)
    for (let r = anchor.row; r < anchor.row + rows; r++) {
      const line = all[r] || (all[r] = [])
      for (let c = anchor.col; c < anchor.col + cols; c++) line[c] = anchor
    }
  }

  function normal (v) {
    if (v === undefined) return null
    if (v instanceof Date) return v.getTime()
    return v
  }

  // A formula cell, with what is being worked out above it since `base`.
  const placeOf = (key) => [key, probes.slice(base ? base.probes : 0), ...evaluating].join('<')

  // The raw result of a formula cell: a value, a FormulaError or a block.
  function resultOf (tab, row, col) {
    const key = keyOf(tab, row, col)
    if (results.has(key)) return results.get(key)
    if (visiting.has(key)) {
      // Asked again while it is being evaluated. Inside a probe that started
      // above this cell, stop the probe; otherwise it is a real cycle.
      if (probes.length && visiting.get(key) < probes[probes.length - 1]) throw new ProbeAbort(key)
      return key === evaluating[evaluating.length - 1] ? OWN_CELL : CIRCLE
    }
    if (base && base.aborts.size && base.aborts.has(placeOf(key))) throw new ProbeAbort()
    const raw = rawAt(tab, row, col)
    const need = depthOf(raw)
    if (need > MAX_DEPTH) {
      stopped.set(key, { kind: 'levels' })
      results.set(key, LIMITED)
      return LIMITED
    }
    if (stack + need > MAX_DEPTH) throw new TooDeep(tab, row, col, placeOf(key))
    stack += need
    visiting.set(key, depth++)
    evaluating.push(key)
    const outer = meter.formula
    meter.formula = 0
    let putOff = false
    let v
    try {
      spend(readingCost(raw))
      const text = spillRefs(refs.toDisplay(raw.slice(1), { tabId: tab.id, tabs }, index))
      const parser = parserFor(tab)
      parseDepth++
      try {
        v = parser.parse(text, { row, col, sheet: tab.name }, true)
      } finally {
        parseDepth--
      }
      if (v === undefined) v = null
      if (v === OWN_CELL) v = CIRCLE
      if (isBlock(v)) {
        if (v.length === 1 && v[0].length === 1) v = v[0][0] === undefined ? null : v[0][0] === OWN_CELL ? CIRCLE : v[0][0]
        else if (!v.length || !v[0].length) v = null
        // A spilled block shows empty cells as 0, as in Excel.
        else v = v.map((line) => line.map((x) => (x === null || x === undefined ? 0 : x === OWN_CELL ? CIRCLE : x)))
      }
    } catch (err) {
      const why = err && err.details instanceof Error && !(err.details instanceof FormulaError) ? err.details : err
      if (why instanceof TooDeep) { putOff = true; why.visiting.push(key) }
      if (why instanceof ProbeAbort || why instanceof TooDeep) throw why
      if (why instanceof Stopped) {
        stopped.set(key, { kind: why.kind, cell: why.cell })
        v = LIMITED
      } else v = new FormulaError(errorCode(err))
    } finally {
      evaluating.pop()
      meter.formula = outer
      stack -= need
      if (!putOff) { visiting.delete(key); depth-- }
    }
    results.set(key, v)
    if (!isBlock(v)) noLongerOpen(tab, col)
    return v
  }

  // Run fn, or return ABORTED if it hit a cell still being evaluated by a
  // caller outside the probe.
  const ABORTED = {}
  function probe (fn, key) {
    probes.push(depth)
    let putOff = false
    try {
      return fn()
    } catch (err) {
      if (err instanceof ProbeAbort) { waitsFor.set(key, err.cell); return ABORTED }
      putOff = err instanceof TooDeep
      throw err
    } finally {
      if (!putOff) probes.pop()
    }
  }

  // Candidates that turned out to depend on a cell in progress: that cell.
  // Until it is finished they would only be stopped at it again.
  const waitsFor = new Map()

  function noteSkip (anchorKey, cellKey) {
    if (!skipped.has(anchorKey)) skipped.set(anchorKey, new Set())
    skipped.get(anchorKey).add(cellKey)
  }

  // How an anchor spills: { rows, cols }, { blocked: reason }, or null when
  // its result is not a block.
  function spillOf (tab, row, col) {
    const key = keyOf(tab, row, col)
    if (spills.has(key)) return spills.get(key)
    const res = resultOf(tab, row, col)
    if (!isBlock(res)) { spills.set(key, null); return null }
    if (deciding.has(key)) return { blocked: { kind: 'circular' } }
    deciding.add(key)
    const rows = res.length
    const cols = width(res)
    let state = { rows, cols }
    let putOff = false
    try {
      if (row + rows - 1 > tab.rows.length || col + cols - 1 > tab.cols.length) {
        state = { blocked: { kind: 'edge', rows: Math.max(0, row + rows - 1 - tab.rows.length), cols: Math.max(0, col + cols - 1 - tab.cols.length) } }
      } else if (rows * cols > MAX_SPILL) {
        state = { blocked: { kind: 'size' } }
      } else {
        const inWay = []
        for (let r = row; r < row + rows; r++) {
          for (let c = col; c < col + cols; c++) {
            if ((r !== row || c !== col) && hasInput(rawAt(tab, r, c))) inWay.push([r, c])
          }
        }
        // A merge in the way blocks it too (proposals/2026-10-04-cell-formats.md).
        const merge = mergesOf(tab).find((m) => m.r1 <= row + rows - 1 && m.r2 >= row && m.c1 <= col + cols - 1 && m.c2 >= col &&
          !(m.r1 === row && m.c1 === col && m.r2 === row && m.c2 === col))
        if (inWay.length) state = { blocked: { kind: 'cells', cells: inWay.slice(0, 5), more: Math.max(0, inWay.length - 5) } }
        else if (merge) state = { blocked: { kind: 'merge', at: [merge.r1, merge.c1] } }
        else {
          // An earlier anchor whose spill reaches into this block wins.
          const earlier = new Set()
          for (let r = row; r < row + rows; r++) {
            for (let c = col; c < col + cols; c++) { const by = filledBy(tab, r, c); if (by) earlier.add(by) }
          }
          for (const e of openCells(tab, row, col + cols - 1).concat(...earlier).sort(readingOrder)) {
            if (e.row > row || (e.row === row && e.col >= col)) continue
            const ekey = keyOf(tab, e.row, e.col)
            if (visiting.has(ekey) || deciding.has(ekey)) { state = { blocked: { kind: 'circular' } }; break }
            const eres = resultOf(tab, e.row, e.col)
            if (!isBlock(eres)) continue
            const eRows = eres.length
            const eCols = width(eres)
            if (e.row + eRows - 1 < row || e.col + eCols - 1 < col) continue
            const es = spillOf(tab, e.row, e.col)
            if (es && !es.blocked) { state = { blocked: { kind: 'overlap', anchor: [e.row, e.col] } }; break }
          }
        }
      }
      // It covers a cell that was looked up (and settled) while it was still
      // being evaluated: its value depends on its own spill.
      if (!state.blocked && skipped.has(key)) {
        for (const ck of skipped.get(key)) {
          const [r, c] = ck.slice(ck.indexOf('|') + 1).split(',').map(Number)
          if (memoRow(tab.id, r)[c] === undefined) continue
          if (r >= row && r < row + rows && c >= col && c < col + cols) { state = { blocked: { kind: 'circular' } }; break }
        }
      }
    } catch (err) {
      if (err instanceof TooDeep) { putOff = true; err.deciding.push(key) }
      throw err
    } finally {
      if (!putOff) deciding.delete(key)
    }
    spills.set(key, state)
    noLongerOpen(tab, col)
    if (!state.blocked) fill(tab, { row, col }, rows, cols)
    return state
  }

  // The anchor whose spill covers an empty cell, if any.
  function coverOf (tab, row, col, cellKey) {
    const anchor = filledBy(tab, row, col)
    for (const cand of openCells(tab, row, col)) {
      if (anchor && readingOrder(cand, anchor) > 0) break
      const ckey = keyOf(tab, cand.row, cand.col)
      if (visiting.has(ckey) || deciding.has(ckey) || visiting.has(waitsFor.get(ckey))) { noteSkip(ckey, cellKey); continue }
      const res = probe(() => resultOf(tab, cand.row, cand.col), ckey)
      if (res === ABORTED) { noteSkip(ckey, cellKey); continue }
      if (!isBlock(res)) continue
      if (row - cand.row >= res.length || col - cand.col >= width(res)) continue
      const st = probe(() => spillOf(tab, cand.row, cand.col), ckey)
      if (st === ABORTED) { noteSkip(ckey, cellKey); continue }
      if (st && !st.blocked) return { anchor: cand, block: res }
    }
    return anchor ? { anchor, block: results.get(keyOf(tab, anchor.row, anchor.col)) } : null
  }

  // Value of a cell as formulas see it: number, string, boolean, null or a
  // FormulaError.
  function valueAt (tab, row, col) {
    const v = settledAt(tab, row, col)
    // What a stopped formula would have given is not known, so neither is the
    // answer of one that reads it.
    if (v === LIMITED && evaluating.length) throw new Stopped('uses', { tab: tab.name, row, col })
    return v
  }
  function settledAt (tab, row, col) {
    const line = memoRow(tab.id, row)
    if (line[col] !== undefined) return line[col]
    const key = keyOf(tab, row, col)
    const raw = rawAt(tab, row, col)
    let v
    if (isFormula(raw)) {
      const res = resultOf(tab, row, col)
      if (isBlock(res)) {
        const st = spillOf(tab, row, col)
        if (st && st.blocked) v = new FormulaError(st.blocked.kind === 'circular' ? CIRCULAR : SPILL)
        else v = normal(res[0][0])
      } else v = normal(res)
    } else if (hasInput(raw)) {
      v = literal(raw)
    } else {
      const cover = coverOf(tab, row, col, key)
      v = cover ? normal(cover.block[row - cover.anchor.row][col - cover.anchor.col]) : null
    }
    // A cell read again while it is still being evaluated gets a cycle error
    // for that reader only; its own value is settled when it finishes.
    if (!visiting.has(key)) line[col] = v
    else unsettled++
    return v
  }

  // The value of a cell nothing else is waiting for. A formula that was put
  // off is worked out next, and then what was waiting for it once more. What
  // was in progress above it (visiting, deciding, probes) stays that way in
  // the meantime, so a circle is still seen as one.
  function settle (tab, row, col) {
    const waiting = [{ depth, probes: probes.length, aborts: new Set() }]
    for (;;) {
      base = waiting[waiting.length - 1]
      let aborted = false
      try {
        if (waiting.length === 1) return valueAt(tab, row, col)
        resultOf(base.tab, base.row, base.col)
      } catch (err) {
        if (err instanceof TooDeep) { waiting.push(Object.assign(err, { depth, probes: probes.length })); continue }
        if (!(err instanceof ProbeAbort)) throw err
        aborted = true
      }
      waiting.pop()
      for (const key of base.visiting) visiting.delete(key)
      for (const key of base.deciding) deciding.delete(key)
      const next = waiting[waiting.length - 1]
      depth = next.depth
      probes.length = next.probes
      if (aborted) next.aborts.add(base.place) // for the probe that asked for it
    }
  }

  // The values of a block. A block read a second time is kept: a column of
  // COUNTIF or VLOOKUP reads the same one in every row.
  const seen = new Set()
  const kept = new Map()
  let keptCells = 0
  let unsettled = 0
  function blockAt (tab, r1, c1, r2, c2, calling) {
    const key = tab.id + '|' + r1 + ',' + c1 + ',' + r2 + ',' + c2
    const cells = Math.max(0, r2 - r1 + 1) * Math.max(0, c2 - c1 + 1)
    let block = kept.get(key)
    if (!block || !LOOKUPS.has(calling)) spend(cells)
    if (!block) {
      const before = unsettled
      block = []
      for (let r = r1; r <= r2; r++) {
        const have = memoRow(tab.id, r)
        const line = []
        for (let c = c1; c <= c2; c++) line.push(have[c] !== undefined && have[c] !== LIMITED ? have[c] : valueAt(tab, r, c))
        block.push(line)
      }
      if (seen.has(key) && unsettled === before && cells <= MAX_KEPT_CELLS) {
        if ((keptCells += cells) > MAX_KEPT_CELLS) { kept.clear(); keptCells = cells }
        kept.set(key, block)
        keep(block)
      } else {
        seen.add(key)
        return block
      }
    }
    return READ_ONLY.has(calling) ? block : block.map((line) => line.slice())
  }

  function tabByName (name) {
    return index.byName.get(String(name).toUpperCase()) || null
  }

  // One parser per tab and nesting level: evaluating a formula can start
  // another (a referenced cell, or a probe), and a parser cannot be reused
  // while it is in the middle of a formula, least of all after a probe stops
  // part way through.
  const parsers = new Map()
  let parseDepth = 0
  function parserFor (tab) {
    const pkey = tab.id + ':' + parseDepth
    if (parsers.has(pkey)) return parsers.get(pkey)
    const p = new FormulaParser({
      functions: fillFunctions(),
      onCell: ({ sheet, row, col }) => {
        const t = sheet ? tabByName(sheet) : tab
        if (!t) throw FormulaError.REF
        return valueAt(t, row, col)
      },
      // Named ranges (proposals/2026-10-04-sheet-tools.md).
      onVariable: (name) => {
        const n = namesOf().get(String(name).toUpperCase())
        if (!n) return null
        // Its cells are gone: a reference to no tab, which gives #REF! when
        // it is read (a throw here, while parsing, would give #ERROR!).
        if (!n.r1 || !n.tab) return { sheet: '\u0000', from: { row: 1, col: 1 }, to: { row: 1, col: 1 } }
        return n.r1 === n.r2 && n.c1 === n.c2
          ? { sheet: n.tab, row: n.r1, col: n.c1 }
          : { sheet: n.tab, from: { row: n.r1, col: n.c1 }, to: { row: n.r2, col: n.c2 } }
      },
      onRange: (ref) => {
        const t = ref.sheet ? tabByName(ref.sheet) : tab
        if (!t) throw FormulaError.REF
        // Whole-column and whole-row ranges come in as up to the parser's max;
        // clamp to what the tab actually has.
        const toRow = Math.min(ref.to.row, t.rows.length)
        const toCol = Math.min(ref.to.col, t.cols.length)
        return blockAt(t, ref.from.row, ref.from.col, toRow, toCol, p.calling)
      }
    })
    // ANCHORARRAY gets its reference unresolved, as OFFSET does, and returns
    // a reference to the block that cell's formula spills.
    p.funsNeedContextAndNoDataRetrieve.push('ANCHORARRAY')
    p.liftArgs = LIFT
    for (const name of FIRST_ERROR) p.functions[name] = passErrors(p.functions[name])
    p.functions.ANCHORARRAY = (context, reference) => {
      if (!reference || !reference.ref || reference.ref.from || !reference.ref.row) throw FormulaError.REF
      const t = reference.ref.sheet ? tabByName(reference.ref.sheet) : tab
      if (!t) throw FormulaError.REF
      const { row, col } = reference.ref
      if (!isFormula(rawAt(t, row, col))) throw FormulaError.REF
      const res = resultOf(t, row, col)
      if (!isBlock(res)) return makeRef(reference.ref.sheet, row, col, 1, 1)
      const st = spillOf(t, row, col)
      if (!st || st.blocked) throw FormulaError.REF
      return makeRef(reference.ref.sheet, row, col, st.rows, st.cols)
    }
    // VLOOKUP reads the first column of a range and the cell it returns, so a
    // wide table takes no more steps than a narrow one.
    p.funsNeedContextAndNoDataRetrieve.push('VLOOKUP')
    const { VLOOKUP } = p.functions
    p.functions.VLOOKUP = (context, lookup, table, col, approximate) => {
      const given = (a) => {
        if (a === undefined) return a
        if (a === null) return { value: 0, isArray: false, omitted: true }
        const { val, isArray } = context.utils.extractRefValue(a)
        return { value: val, isArray }
      }
      if (!table || !table.ref || !table.ref.from) return VLOOKUP(given(lookup), given(table), given(col), given(approximate))
      const { from, to, sheet } = table.ref
      const t = sheet ? tabByName(sheet) : tab
      if (!t) throw FormulaError.REF
      const first = blockAt(t, from.row, from.col, Math.min(to.row, t.rows.length), from.col, 'VLOOKUP')
      return VLOOKUP(given(lookup), { value: first, isArray: true }, given(col), given(approximate),
        { width: Math.min(to.col, t.cols.length) - from.col + 1, at: (r, c) => valueAt(t, from.row + r, from.col + c) })
    }
    // SUBTOTAL 101-111 and AGGREGATE with options 1, 3, 5 or 7 skip hidden
    // rows (proposals/2026-10-04-sheet-tools.md). Rows a filter hides do not
    // count: a filter is one person's own and every device must agree. A cell
    // that is a subtotal itself is left out, so nothing counts twice, except
    // by AGGREGATE with options 4 to 7.
    p.funsNeedContextAndNoDataRetrieve.push('SUBTOTAL', 'AGGREGATE')
    const total = (code, ...args) => {
      const name = TOTALS[code]
      if (!name) throw FormulaError.VALUE
      return p.functions[name](...args)
    }
    const scalar = (context, a) => context.utils.extractRefValue(a).val
    const valuesOf = (context, a, skipHidden, skipTotals) => {
      if (!a || !a.ref) return { value: scalar(context, a), isArray: Array.isArray(a && a.value) }
      const r = a.ref
      const t = r.sheet ? tabByName(r.sheet) : tab
      if (!t) throw FormulaError.REF
      const from = r.from || r
      const to = r.to || r
      const hidden = skipHidden ? hiddenRowsOf(t) : null
      const totals = skipTotals ? totalsOf(t) : new Map()
      const out = []
      spend(Math.max(0, Math.min(to.row, t.rows.length) - from.row + 1) * Math.max(0, Math.min(to.col, t.cols.length) - from.col + 1))
      for (let row = from.row; row <= Math.min(to.row, t.rows.length); row++) {
        if (hidden && hidden.has(t.rows[row - 1])) continue
        const line = []
        const skip = totals.get(row)
        for (let col = from.col; col <= Math.min(to.col, t.cols.length); col++) line.push(skip && skip.has(col) ? null : valueAt(t, row, col))
        out.push(line)
      }
      return { value: out.length ? out : [[null]], isArray: true }
    }
    const joined = (context, refs, skip, skipTotals) => {
      // (A1:A3,C1:C3) is two ranges.
      const each = refs.flatMap((a) => (a instanceof Collection ? a.refs : [a]))
      const lines = each.flatMap((a) => { const v = valuesOf(context, a, skip, skipTotals).value; return Array.isArray(v) ? v : [[v]] })
      return { value: lines.flat().map((v) => [v]), isArray: true }
    }
    // An error in them is the answer, unless it is to be left out. 2 and 3
    // are COUNT and COUNTA, which count past it.
    const withoutErrors = (list, code, leaveOut) => {
      if (leaveOut) return { value: [list.value].flat(2).filter((v) => !(v instanceof FormulaError)).map((v) => [v]), isArray: true }
      const error = code !== 2 && code !== 3 && firstError(list.value)
      if (error) throw error
      return list
    }
    p.functions.SUBTOTAL = (context, code, ...refs) => {
      const n = Math.trunc(Number(scalar(context, code)))
      const what = n > 100 ? n - 100 : n
      if (what > 11) throw FormulaError.VALUE
      return total(what, withoutErrors(joined(context, refs, n > 100, true), what))
    }
    p.functions.AGGREGATE = (context, code, options, ...rest) => {
      const n = Math.trunc(Number(scalar(context, code)))
      const opt = Math.trunc(Number(scalar(context, options)))
      const skip = [1, 3, 5, 7].includes(opt)
      const leaveOut = [2, 3, 6, 7].includes(opt)
      // 14 to 19 take an array and k; the others any number of ranges.
      if (n >= 14) return total(n, withoutErrors(valuesOf(context, rest[0], skip, opt < 4), n, leaveOut), { value: scalar(context, rest[1]) })
      return total(n, withoutErrors(joined(context, rest, skip, opt < 4), n, leaveOut))
    }
    // HYPERLINK(address, [label]) shows the label (else the address) and
    // makes its own cell a link (proposals/2026-10-18-sheet-links.md). A
    // cell that refers to it gets only the text, as in Excel.
    const first = (a) => {
      const v = a && !a.omitted ? a.value : undefined
      const x = Array.isArray(v) ? (Array.isArray(v[0]) ? v[0][0] : v[0]) : v
      if (x instanceof FormulaError) throw x
      return x === undefined || x === null ? '' : x
    }
    p.functions.HYPERLINK = (address, label) => {
      const to = String(first(address))
      if (evaluating.length) links.set(evaluating[evaluating.length - 1], to)
      return label && !label.omitted ? first(label) : to
    }
    parsers.set(pkey, p)
    return p
  }

  // Result: per tab, "row,col" -> { value } or { error }, for every non-empty
  // cell and every cell a spill fills. Anchors carry `spill: { rows, cols }`
  // or, when blocked, `blocked`; filled cells carry `from: [row, col]`.
  // Cells are evaluated in reading order (tab, row, column), so a cycle comes
  // out the same on every device.
  const toCell = (v) => (v instanceof FormulaError ? { error: v.error } : { value: normal(v) })
  const result = new Map()
  metered(meter, () => { for (const tab of index.byId.values()) evaluateTab(tab) })
  function evaluateTab (tab) {
    const cells = doc.getMap('tab:' + tab.id).get('cells')
    const order = []
    for (const [key, raw] of cells.entries()) {
      const [rowId, colId] = key.split(':')
      const row = tab.rowIndex.get(rowId)
      const col = tab.colIndex.get(colId)
      if (row === undefined || col === undefined) continue // orphan from a concurrent delete
      order.push({ row, col, raw })
    }
    order.sort((a, b) => a.row - b.row || a.col - b.col)
    const out = new Map()
    for (const { row, col, raw } of order) {
      const cell = toCell(settle(tab, row, col))
      if (isFormula(raw)) {
        if (VOLATILE.test(raw)) cell.volatile = true
        if (links.has(keyOf(tab, row, col)) && !cell.error) cell.link = links.get(keyOf(tab, row, col))
        const st = spills.get(keyOf(tab, row, col))
        if (cell.error === LIMIT) cell.stopped = stopped.get(keyOf(tab, row, col))
        if (st && st.blocked) cell.blocked = st.blocked
        else if (st) cell.spill = { rows: st.rows, cols: st.cols }
      }
      out.set(row + ',' + col, cell)
    }
    for (const { row, col, raw } of order) {
      if (!isFormula(raw)) continue
      const st = spills.get(keyOf(tab, row, col))
      if (!st || st.blocked) continue
      const block = results.get(keyOf(tab, row, col))
      for (let r = 0; r < st.rows; r++) {
        for (let c = 0; c < st.cols; c++) {
          if (r === 0 && c === 0) continue
          const v = block[r] && block[r][c]
          const cell = toCell(v === undefined ? FormulaError.NA : v)
          cell.from = [row, col]
          out.set((row + r) + ',' + (col + c), cell)
        }
      }
    }
    result.set(tab.id, out)
  }
  // A formula that is in no cell, worked out as if it sat in (row, col) of a
  // tab: conditional formatting's formula rules. text: A1 form, no "=".
  // `work` (newMeter) counts the steps of all the calls that share it;
  // `work.over` once there were too many.
  result.evaluateAt = (tabId, row, col, text, work = newMeter()) => {
    const tab = tabs.find((t) => t.id === tabId)
    if (!tab) return null
    parseDepth++
    work.formula = 0
    try {
      if (depthOf(text) > MAX_DEPTH) throw new Stopped('levels')
      const v = metered(work, () => { spend(readingCost(text)); return parserFor(tab).parse(spillRefs(text), { row, col, sheet: tab.name }, true) })
      return isBlock(v) ? (v[0] && v[0][0]) : v
    } catch (err) {
      if (err instanceof Stopped || err.details instanceof Stopped) work.over = true
      return new FormulaError(errorCode(err))
    } finally {
      parseDepth--
    }
  }
  return result
}

// Numbers are shown rounded to 15 significant digits, as Excel does.
function displayNumber (n) {
  if (!Number.isFinite(n)) return String(n)
  return String(Number(n.toPrecision(15)))
}

module.exports = { evaluateSheet, displayNumber, literal, CIRCULAR, SPILL }
