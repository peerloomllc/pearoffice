// Typed and imported Excel error literals (#NULL!, #DIV/0!, #VALUE!, #REF!,
// #NAME?, #NUM! and #N/A) behave as errors rather than text.

const test = require('node:test')
const assert = require('node:assert/strict')
const XLSX = require('xlsx')
const model = require('../src/sheet/sheetModel')
const { evaluateSheet } = require('../src/sheet/formula')
const { workbookToTabs, textInput } = require('../src/sheet/xlsxMap')

test('typed error literals evaluate as errors and propagate through totals', () => {
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Errors' })
  const tab = model.tabIds(doc)[0]
  const errs = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A']
  errs.forEach((e, i) => {
    model.setCell(doc, tab, i + 1, 1, e)
    model.setCell(doc, tab, i + 1, 2, '=ISERROR(A' + (i + 1) + ')')
  })
  model.setCell(doc, tab, 8, 1, '10')
  model.setCell(doc, tab, 9, 1, '=SUM(A7:A8)')
  model.setCell(doc, tab, 10, 1, '=ISNA(A7)')
  model.setCell(doc, tab, 11, 1, '=IFNA(A7,"fallback")')
  model.setCell(doc, tab, 12, 1, '#n/a')
  model.setCell(doc, tab, 13, 1, "'#N/A")
  model.setCell(doc, tab, 14, 1, '=ISNA(A13)')
  model.setCell(doc, tab, 15, 1, '=SUM(A8,A13)')
  const values = evaluateSheet(doc).get(tab)
  errs.forEach((e, i) => {
    assert.equal(values.get((i + 1) + ',1').error, e)
    assert.equal(values.get((i + 1) + ',2').value, true)
  })
  assert.equal(values.get('9,1').error, '#N/A')
  assert.equal(values.get('10,1').value, true)
  assert.equal(values.get('11,1').value, 'fallback')
  assert.equal(values.get('12,1').error, '#N/A')
  assert.equal(values.get('13,1').value, '#N/A')
  assert.equal(values.get('13,1').error, undefined)
  assert.equal(values.get('14,1').value, false)
  assert.equal(values.get('15,1').value, 10)
})

test('textInput keeps string error text quoted while imported error cells stay errors', () => {
  assert.equal(textInput('#N/A'), "'#N/A")
  assert.equal(textInput('#div/0!'), "'#div/0!")
  assert.equal(textInput('hello'), 'hello')
  const wb = XLSX.utils.book_new()
  const ws = {
    A1: { t: 'e', v: 0x2A, w: '#N/A' },
    A2: { t: 's', v: '#N/A' },
    '!ref': 'A1:A2'
  }
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  const { tabs } = workbookToTabs(XLSX, wb)
  assert.equal(tabs[0].cells[0][2], '#N/A')
  assert.equal(tabs[0].cells[1][2], "'#N/A")
})
