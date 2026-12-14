// Parse typed or pasted spreadsheet cell input into a stored value and an
// Excel/SSF number format code. Returns { input, numFmt } when recognized,
// or null when the input should be stored as-is (formulas, forced text with
// a leading apostrophe, plain numbers, booleans or ordinary text).

const { dateCell } = require('./importValues')

const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
}

const ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?$/i
const NUM_DATE = /^(\d{1,2})([/-])(\d{1,2})\2(\d{2}|\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?$/i
const DMY_TEXT = /^(\d{1,2})([\s-]+)([A-Za-z]{3,9})(?:(?:[\s,-]+)(\d{2}|\d{4}))?$/
const MDY_TEXT = /^([A-Za-z]{3,9})([\s-]+)(\d{1,2})(?:(?:,\s*|\s+|-)(\d{2}|\d{4}))?$/
const TIME_ONLY = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?$/i
const PERCENT = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*%$/
const CURRENCY = /^([+-]?)\s*([$€£¥₹])\s*([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/
const GROUPED = /^([+-]?\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/

let cachedDayFirst = null

// Detect whether the device's locale writes day before month (e.g. en-GB,
// en-IN, de-DE) vs month before day (e.g. en-US).
function isDayFirstLocale () {
  if (cachedDayFirst !== null) return cachedDayFirst
  try {
    const parts = new Intl.DateTimeFormat(undefined).formatToParts(new Date(2000, 11, 25))
    const d = parts.findIndex((p) => p.type === 'day')
    const m = parts.findIndex((p) => p.type === 'month')
    cachedDayFirst = d !== -1 && m !== -1 && d < m
  } catch {
    cachedDayFirst = false
  }
  return cachedDayFirst
}

function fullYear (raw) {
  const n = Number(raw)
  if (raw.length === 4) return n
  return n <= 29 ? 2000 + n : 1900 + n
}

function parseClock (hRaw, minRaw, secRaw, ampm) {
  let h = Number(hRaw)
  const min = Number(minRaw)
  const sec = secRaw ? Number(secRaw) : 0
  if (min > 59 || sec > 59) return null
  if (ampm) {
    if (h < 1 || h > 12) return null
    const pm = ampm.toUpperCase() === 'PM'
    h = (h % 12) + (pm ? 12 : 0)
  } else if (h > 23) {
    return null
  }
  const fmt = ampm
    ? (secRaw ? 'h:mm:ss AM/PM' : 'h:mm AM/PM')
    : (secRaw ? 'hh:mm:ss' : 'hh:mm')
  return { h, min, sec, fmt }
}

function parseUserInput (raw, opts = {}) {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s || s[0] === '=' || s[0] === "'") return null

  const dayFirst = opts.dayFirst !== undefined ? Boolean(opts.dayFirst) : isDayFirstLocale()
  const nowYear = opts.now ? opts.now.getFullYear() : new Date().getFullYear()

  // ISO date: 2005-11-10, 2005-11-10 14:30, 2005-11-10T14:30:00
  const iso = ISO_DATE.exec(s)
  if (iso) {
    let clk = { h: 0, min: 0, sec: 0, fmt: null }
    if (iso[4] !== undefined) {
      clk = parseClock(iso[4], iso[5], iso[6], iso[7])
      if (!clk) return null
    }
    const cell = dateCell(Number(iso[1]), Number(iso[2]), Number(iso[3]), clk.h, clk.min, clk.sec)
    if (!cell) return null
    return { input: cell[0], numFmt: clk.fmt ? 'yyyy-mm-dd ' + clk.fmt : 'yyyy-mm-dd' }
  }

  // Numeric date with / or -: 11-10-2005, 11/10/2005, 25-12-05
  const numDate = NUM_DATE.exec(s)
  if (numDate) {
    const a = Number(numDate[1])
    const sep = numDate[2]
    const b = Number(numDate[3])
    const yStr = numDate[4]
    let m, d, usedDayFirst
    if (a > 12 && b <= 12) { d = a; m = b; usedDayFirst = true }
    else if (b > 12 && a <= 12) { m = a; d = b; usedDayFirst = false }
    else if (a <= 12 && b <= 12) {
      usedDayFirst = dayFirst
      if (dayFirst) { d = a; m = b } else { m = a; d = b }
    } else return null

    let clk = { h: 0, min: 0, sec: 0, fmt: null }
    if (numDate[5] !== undefined) {
      clk = parseClock(numDate[5], numDate[6], numDate[7], numDate[8])
      if (!clk) return null
    }
    const cell = dateCell(fullYear(yStr), m, d, clk.h, clk.min, clk.sec)
    if (!cell) return null
    const yFmt = yStr.length === 2 ? 'yy' : 'yyyy'
    const dFmt = usedDayFirst ? 'dd' + sep + 'mm' + sep + yFmt : 'mm' + sep + 'dd' + sep + yFmt
    return { input: cell[0], numFmt: clk.fmt ? dFmt + ' ' + clk.fmt : dFmt }
  }

  // Day-Month(-Year): 11-Oct-2005, 11 Oct 2005, 11 October 2005, 11 Oct
  const dmy = DMY_TEXT.exec(s)
  if (dmy) {
    const m = MONTHS[dmy[3].toLowerCase()]
    if (m) {
      const y = dmy[4] ? fullYear(dmy[4]) : nowYear
      const cell = dateCell(y, m, Number(dmy[1]))
      if (cell) {
        const sep = dmy[2].includes('-') ? '-' : ' '
        const mFmt = dmy[3].length > 4 ? 'mmmm' : 'mmm'
        const numFmt = dmy[4]
          ? 'd' + sep + mFmt + sep + (dmy[4].length === 2 ? 'yy' : 'yyyy')
          : 'd' + sep + mFmt
        return { input: cell[0], numFmt }
      }
    }
  }

  // Month-Day(-Year): Oct 11, 2005, October 11, 2005, Oct 11
  const mdy = MDY_TEXT.exec(s)
  if (mdy) {
    const m = MONTHS[mdy[1].toLowerCase()]
    if (m) {
      const y = mdy[4] ? fullYear(mdy[4]) : nowYear
      const cell = dateCell(y, m, Number(mdy[3]))
      if (cell) {
        const mFmt = mdy[1].length > 4 ? 'mmmm' : 'mmm'
        const numFmt = mdy[4]
          ? mFmt + ' d, ' + (mdy[4].length === 2 ? 'yy' : 'yyyy')
          : mFmt + ' d'
        return { input: cell[0], numFmt }
      }
    }
  }

  // Standalone time: 14:30, 14:30:05, 2:30 PM
  const tm = TIME_ONLY.exec(s)
  if (tm) {
    const clk = parseClock(tm[1], tm[2], tm[3], tm[4])
    if (!clk) return null
    const frac = (clk.h * 3600 + clk.min * 60 + clk.sec) / 86400
    return { input: String(Math.round(frac * 1e10) / 1e10), numFmt: clk.fmt }
  }

  // Percentage: 12%, 12.5%, -3%
  const pct = PERCENT.exec(s)
  if (pct) {
    const val = Number((Number(pct[1]) / 100).toPrecision(12))
    return { input: String(val), numFmt: pct[1].includes('.') ? '0.00%' : '0%' }
  }

  // Currency: $1,234.50, -$50, €100, £1,000, ₹500
  const cur = CURRENCY.exec(s)
  if (cur && !(cur[1] && cur[3])) {
    const sign = cur[1] || cur[3] || ''
    const sym = cur[2]
    const dec = cur[5]
    const val = Number(sign + cur[4].replace(/,/g, '') + (dec ? '.' + dec : ''))
    if (!Number.isNaN(val)) {
      return { input: String(val), numFmt: sym + '#,##0' + (dec ? '.00' : '') }
    }
  }

  // Grouped number with thousands commas: 1,234 or 1,234.56
  const grp = GROUPED.exec(s)
  if (grp) {
    const val = Number(s.replace(/,/g, ''))
    if (!Number.isNaN(val)) {
      return { input: String(val), numFmt: grp[2] ? '#,##0.00' : '#,##0' }
    }
  }

  return null
}

module.exports = { parseUserInput, isDayFirstLocale }
