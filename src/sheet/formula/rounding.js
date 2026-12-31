// Rounding as Excel does it: at its 15 digits (near.js), else ROUNDUP(1.1,1)
// would be 1.2 and ROUND(1.005,2) 1.

const { FormulaHelpers: H, Types } = require('./vendor/fast-formula-parser/formulas/helpers')
const ssf = require('./vendor/fast-formula-parser/ssf/ssf')
const { near } = require('./near')

function roundWith (whole, number, digits) {
  number = H.accept(number, Types.NUMBER)
  digits = Math.trunc(H.accept(digits, Types.NUMBER, 0))
  const power = Math.pow(10, Math.abs(digits))
  const size = Math.abs(number)
  if (digits > 0 && !(size * power < 1e15)) return number // no more digits than that
  if (digits < 0 && !isFinite(power)) return 0
  const rounded = whole(near(digits > 0 ? size * power : size / power))
  return (number < 0 ? -1 : 1) * (digits > 0 ? rounded / power : rounded * power) || 0
}

const ROUND = (number, digits) => roundWith(Math.round, number, digits)
const ROUNDUP = (number, digits) => roundWith(Math.ceil, number, digits)
const ROUNDDOWN = (number, digits) => roundWith(Math.floor, number, digits)

const places = (decimals) => (decimals > 0 ? '.' + '0'.repeat(decimals) : '')

function FIXED (number, decimals, noCommas) {
  decimals = Math.trunc(H.accept(decimals, Types.NUMBER, 2))
  noCommas = H.accept(noCommas, Types.BOOLEAN, false)
  return ssf.format((noCommas ? '0' : '#,##0') + places(decimals), ROUND(number, decimals))
}

function DOLLAR (number, decimals) {
  decimals = Math.trunc(H.accept(decimals, Types.NUMBER, 2))
  const money = '$#,##0' + places(decimals)
  return ssf.format(money + ';(' + money + ')', ROUND(number, decimals))
}

module.exports = { rounding: { ROUND, ROUNDUP, ROUNDDOWN, TRUNC: ROUNDDOWN, FIXED, DOLLAR } }
