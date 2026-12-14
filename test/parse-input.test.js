// Typed and pasted cell input parsing (dates, times, percentages, currency,
// grouped numbers) and SSF format round-trips.

const test = require('node:test')
const assert = require('node:assert/strict')
const { parseUserInput } = require('../src/sheet/parseInput')
const SSF = require('../src/sheet/formula/vendor/fast-formula-parser/ssf/ssf')

test('parses hyphen and slash dates with locale order and unambiguous overrides', () => {
  // Month-first (en-US): 11-10-2005 is Nov 10, 2005 (serial 38666).
  const us = parseUserInput('11-10-2005', { dayFirst: false })
  assert.deepEqual(us, { input: '38666', numFmt: 'mm-dd-yyyy' })
  assert.equal(SSF.format('d-mmm-yyyy', Number(us.input)), '10-Nov-2005')
  assert.equal(SSF.format('yyyy-mm-dd', Number(us.input)), '2005-11-10')
  assert.equal(SSF.format('0.00', Number(us.input)), '38666.00')

  // Day-first (en-GB / en-IN): 11-10-2005 is 11 Oct 2005 (serial 38636).
  const dmy = parseUserInput('11-10-2005', { dayFirst: true })
  assert.deepEqual(dmy, { input: '38636', numFmt: 'dd-mm-yyyy' })
  assert.equal(SSF.format('d-mmm-yyyy', Number(dmy.input)), '11-Oct-2005')

  // Unambiguous dates ignore locale default.
  assert.deepEqual(parseUserInput('25-12-2005', { dayFirst: false }), { input: '38711', numFmt: 'dd-mm-yyyy' })
  assert.deepEqual(parseUserInput('12/25/2005', { dayFirst: true }), { input: '38711', numFmt: 'mm/dd/yyyy' })

  // Two-digit years pivot at 29/30.
  assert.deepEqual(parseUserInput('11-10-05', { dayFirst: false }), { input: '38666', numFmt: 'mm-dd-yy' })
  assert.deepEqual(parseUserInput('11/10/98', { dayFirst: false }), { input: '36109', numFmt: 'mm/dd/yy' })

  // Date with time.
  const dt = parseUserInput('11/10/2005 2:30 PM', { dayFirst: false })
  assert.equal(dt.numFmt, 'mm/dd/yyyy h:mm AM/PM')
  assert.equal(SSF.format(dt.numFmt, Number(dt.input)), '11/10/2005 2:30 PM')
})

test('parses ISO and named-month dates', () => {
  assert.deepEqual(parseUserInput('2005-11-10'), { input: '38666', numFmt: 'yyyy-mm-dd' })
  assert.deepEqual(parseUserInput('2005-11-10 14:30'), { input: '38666.60416667', numFmt: 'yyyy-mm-dd hh:mm' })
  assert.deepEqual(parseUserInput('11-Oct-2005'), { input: '38636', numFmt: 'd-mmm-yyyy' })
  assert.deepEqual(parseUserInput('11 Oct 2005'), { input: '38636', numFmt: 'd mmm yyyy' })
  assert.deepEqual(parseUserInput('11 October 2005'), { input: '38636', numFmt: 'd mmmm yyyy' })
  assert.deepEqual(parseUserInput('Oct 11, 2005'), { input: '38636', numFmt: 'mmm d, yyyy' })
  assert.deepEqual(parseUserInput('November 10, 2005'), { input: '38666', numFmt: 'mmmm d, yyyy' })

  const now = new Date(2026, 0, 1)
  const short = parseUserInput('11 Oct', { now })
  assert.equal(short.numFmt, 'd mmm')
  assert.equal(SSF.format('yyyy-mm-dd', Number(short.input)), '2026-10-11')
})

test('parses standalone times, percentages, currency and grouped numbers', () => {
  const t1 = parseUserInput('14:30')
  assert.equal(t1.numFmt, 'hh:mm')
  assert.equal(SSF.format(t1.numFmt, Number(t1.input)), '14:30')

  const t2 = parseUserInput('2:30 PM')
  assert.equal(t2.numFmt, 'h:mm AM/PM')
  assert.equal(SSF.format(t2.numFmt, Number(t2.input)), '2:30 PM')

  const t3 = parseUserInput('12:00 AM')
  assert.equal(Number(t3.input), 0)

  assert.deepEqual(parseUserInput('12%'), { input: '0.12', numFmt: '0%' })
  assert.deepEqual(parseUserInput('12.5%'), { input: '0.125', numFmt: '0.00%' })
  assert.deepEqual(parseUserInput('$1,234.50'), { input: '1234.5', numFmt: '$#,##0.00' })
  assert.deepEqual(parseUserInput('-$50'), { input: '-50', numFmt: '$#,##0' })
  assert.deepEqual(parseUserInput('€100'), { input: '100', numFmt: '€#,##0' })
  assert.deepEqual(parseUserInput('1,234'), { input: '1234', numFmt: '#,##0' })
  assert.deepEqual(parseUserInput('1,234.56'), { input: '1234.56', numFmt: '#,##0.00' })
})

test('leaves formulas, forced text, plain numbers and invalid dates untouched', () => {
  for (const s of [
    '', '   ', '=11-10-2005', "'11-10-2005", '55', '-3.14', 'TRUE',
    'hello', 'March', '555-123-4567', '3-2', '31-02-2005', '13-13-2005',
    '11-10/2005', '25:00', '13:00 PM', '-$+50'
  ]) {
    assert.equal(parseUserInput(s), null, 'expected null for ' + JSON.stringify(s))
  }
})
