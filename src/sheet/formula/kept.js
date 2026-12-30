// Blocks of cells that several formulas read, kept by index.js for the next
// one. For lookups there is a list of where each value is, so a column of
// VLOOKUP or COUNTIF does not go through the same cells again in every row.

const FormulaError = require('./vendor/fast-formula-parser/formulas/error')
const { spend } = require('./limits')

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i
const NONE = []
const kept = new WeakMap() // block -> null, or value -> rows once asked for

// The same for all values some function takes as equal: 5 and "5", "Ab" and
// "aB". The functions still compare the cells they are pointed to.
function alike (v) {
  if (typeof v === 'string') return NUMBER.test(v.trim()) ? Number(v) : v.toUpperCase()
  if (v instanceof FormulaError) return v.error
  return v === undefined ? null : v
}

const keep = (block) => { kept.set(block, null) }

// The rows of a kept block whose first cell may equal the number, text, TRUE
// or FALSE `v`, from the top. null for any other block or value: go through
// all of it.
function rowsLike (block, v) {
  if (!kept.has(block) || v === undefined || typeof v === 'object') return null
  let where = kept.get(block)
  if (!where) {
    where = new Map()
    block.forEach((line, r) => {
      const key = alike(line[0])
      if (where.has(key)) where.get(key).push(r)
      else where.set(key, [r])
    })
    kept.set(block, where)
  }
  const rows = where.get(alike(v)) || NONE
  spend(rows.length)
  return rows
}

// Where the search for the number `v` in the first column has to look when the
// numbers in it only go up: from the last one below `v` to the second one above
// it, `to` not included. All the rows for any other block or value.
const rising = new WeakMap() // kept block -> its rows with a number, or null
function rowsAround (block, v) {
  const all = { from: 0, to: block.length }
  if (!kept.has(block) || typeof v !== 'number') return all
  if (!rising.has(block)) {
    const rows = []
    block.forEach((line, r) => { if (typeof line[0] === 'number') rows.push(r) })
    rising.set(block, rows.every((r, i) => !i || block[rows[i - 1]][0] <= block[r][0]) ? rows : null)
  }
  const rows = rising.get(block)
  if (!rows) return all
  // how many of the numbers pass, which are the first ones
  const count = (test) => {
    let lo = 0
    let hi = rows.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (test(block[rows[mid]][0])) lo = mid + 1; else hi = mid }
    return lo
  }
  const below = count((n) => n < v)
  const last = Math.min(count((n) => n <= v) + 1, rows.length - 1)
  return { from: below ? rows[below - 1] : 0, to: last < 0 ? 0 : rows[last] + 1 }
}

// Called before going through this many cells of a block. One that is not kept
// was paid for when it was read.
const goThrough = (block, cells) => { if (kept.has(block)) spend(cells) }

module.exports = { NUMBER, keep, rowsLike, rowsAround, goThrough }
