// How much work a formula may do. It is counted in steps (one cell read, one
// value made), never in time, so a slow phone and a fast computer stop the
// same formula and show the same cells.

const FORMULA_STEPS = 25000000 // one formula
const FILE_STEPS = 500000000 // all formulas of a file together
const SMALL_STEPS = 1000 // still allowed once the file's steps are used up
const MAX_TEXT = 1000000 // characters in one text

const LIMIT = '#LIMIT!'

// Thrown to stop a formula. Not a FormulaError, so IFERROR and the like
// cannot carry on with it. kind: 'formula', 'file' or 'text' (one of the
// limits above), 'levels' (index.js) or 'uses' for a formula that reads a
// stopped one, `cell`.
class Stopped extends Error {
  constructor (kind, cell) {
    super('stopped: ' + kind)
    this.kind = kind
    if (cell) this.cell = cell
  }
}

const newMeter = () => ({ formula: 0, file: 0 })
let meter = null // the running evaluation's

// Count the steps `fn` spends on `m`.
function metered (m, fn) {
  const outer = meter
  meter = m
  try { return fn() } finally { meter = outer }
}

// Called before the work is done.
function spend (steps) {
  if (!meter) return
  if (!(meter.formula + steps <= FORMULA_STEPS)) throw new Stopped('formula')
  if (meter.file + steps > FILE_STEPS && meter.formula + steps > SMALL_STEPS) throw new Stopped('file')
  meter.formula += steps
  meter.file += steps
}

// Called before a block of this many cells is made: more work than reading.
const spendBlock = (cells) => spend(cells * 10)

// Called before a text of this many characters is made.
function spendText (length) {
  if (!meter) return
  if (!(length <= MAX_TEXT)) throw new Stopped('text')
  spend(Math.ceil(length / 16))
}

module.exports = { FORMULA_STEPS, FILE_STEPS, MAX_TEXT, LIMIT, Stopped, newMeter, metered, spend, spendBlock, spendText }
