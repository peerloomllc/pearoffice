// A function over cells gives the first error in them, as in Excel: a total
// that leaves out a cell would be wrong without a sign. Left out here:
// functions that count past an error or look for a value (COUNT, COUNTA,
// MATCH), those with a criterion, where only an error in a cell that fits
// counts (criteria.js), and SUBTOTAL and AGGREGATE (index.js).

const FormulaError = require('./vendor/fast-formula-parser/formulas/error')
const Collection = require('./vendor/fast-formula-parser/grammar/type/collection')

const FIRST_ERROR = ('SUM AVERAGE AVERAGEA MAX MAXA MIN MINA MEDIAN PRODUCT SUMSQ SUMPRODUCT SUMX2MY2 SUMX2PY2 SUMXMY2 ' +
  'STDEV STDEV.S STDEV.P STDEVA STDEVPA VAR VAR.S VAR.P VARA VARPA AVEDEV DEVSQ GEOMEAN HARMEAN SKEW SKEW.P KURT ' +
  'MODE.SNGL MODE.MULT LARGE SMALL RANK.EQ RANK.AVG PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC ' +
  'QUARTILE.EXC QUARTILE.INC TRIMMEAN FREQUENCY CORREL PEARSON RSQ SLOPE INTERCEPT STEYX COVARIANCE.P COVARIANCE.S ' +
  'FORECAST FORECAST.LINEAR LINEST LOGEST TREND GROWTH PROB CHISQ.TEST F.TEST T.TEST Z.TEST GCD LCM MULTINOMIAL ' +
  'SERIESSUM MDETERM MINVERSE NPV IRR MIRR XNPV XIRR NETWORKDAYS NETWORKDAYS.INTL WORKDAY WORKDAY.INTL ' +
  'AND OR XOR CONCAT CONCATENATE TEXTJOIN').split(' ')

// What a formula gets for its own cell. A total leaves only that out, so
// =SUM(A:A) at the bottom of column A is the total of the others.
const OWN_CELL = new FormulaError('#CIRCULAR!', 'its own cell')

function firstError (v) {
  if (v instanceof FormulaError) return v === OWN_CELL ? null : v
  if (v instanceof Collection) v = v.data
  if (Array.isArray(v)) {
    for (const item of v) {
      const error = firstError(item)
      if (error) return error
    }
  }
  return null
}

const passErrors = (impl) => (...args) => {
  for (const a of args) {
    const error = firstError(a && a.value)
    if (error) throw error
  }
  return impl(...args)
}

module.exports = { OWN_CELL, FIRST_ERROR, firstError, passErrors }
