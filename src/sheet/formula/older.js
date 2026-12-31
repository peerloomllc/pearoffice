// Function names from before Excel 2010. Older workbooks use them and Excel
// still takes them. Each is worked out as the function that replaced it, so
// limits, ranges and errors go by that one (grammar/hooks.js, _callFunction).
// They are not suggested while typing; the newer ones are. TDIST has no single
// newer one and is in fills.js.

// The older name -> the newer one, and the arguments where they differ.
const OLDER = {
  BETADIST: ['BETA.DIST', (x, alpha, beta, ...ends) => [x, alpha, beta, true, ...ends]],
  BETAINV: ['BETA.INV'],
  BINOMDIST: ['BINOM.DIST'],
  CHIDIST: ['CHISQ.DIST.RT'],
  CHIINV: ['CHISQ.INV.RT'],
  CHITEST: ['CHISQ.TEST'],
  CONFIDENCE: ['CONFIDENCE.NORM'],
  COVAR: ['COVARIANCE.P'],
  CRITBINOM: ['BINOM.INV'],
  EXPONDIST: ['EXPON.DIST'],
  FDIST: ['F.DIST.RT'],
  FINV: ['F.INV.RT'],
  FTEST: ['F.TEST'],
  GAMMADIST: ['GAMMA.DIST'],
  GAMMAINV: ['GAMMA.INV'],
  HYPGEOMDIST: ['HYPGEOM.DIST', (...args) => [...args, false]],
  LOGINV: ['LOGNORM.INV'],
  LOGNORMDIST: ['LOGNORM.DIST', (...args) => [...args, true]],
  MODE: ['MODE.SNGL'],
  NEGBINOMDIST: ['NEGBINOM.DIST', (...args) => [...args, false]],
  NORMDIST: ['NORM.DIST'],
  NORMINV: ['NORM.INV'],
  NORMSDIST: ['NORM.S.DIST', (z) => [z, true]],
  NORMSINV: ['NORM.S.INV'],
  PERCENTILE: ['PERCENTILE.INC'],
  PERCENTRANK: ['PERCENTRANK.INC'],
  POISSON: ['POISSON.DIST'],
  QUARTILE: ['QUARTILE.INC'],
  RANK: ['RANK.EQ'],
  STDEVP: ['STDEV.P'],
  TINV: ['T.INV.2T'],
  TTEST: ['T.TEST'],
  VARP: ['VAR.P'],
  WEIBULL: ['WEIBULL.DIST'],
  ZTEST: ['Z.TEST']
}

module.exports = { OLDER }
