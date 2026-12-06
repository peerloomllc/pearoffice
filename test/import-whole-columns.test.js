// Colour rules, checks and names in a file often cover whole columns or rows
// (C24:C1048576, Excel's last row). An import stops them at the end of the
// tab: growing the tab to a million rows made a 24 KB file crash the app.

const test = require('node:test')
const assert = require('node:assert/strict')
const model = require('../src/sheet/sheetModel')

test('whole-column ranges stop at the end of the tab', () => {
  const doc = model.createDoc()
  model.initSheet(doc)
  const tabs = [{
    name: 'A',
    cells: [[1, 1, 'Name'], [23, 4, 'last']],
    widths: {},
    condFormats: [
      { range: 'D24:D1048576', kind: 'formula', formula: 'LEN($D24)>100', style: { fill: '#ff0000' } },
      { range: 'A1:XFD1', kind: 'blank', style: { fill: '#00ff00' } },
      { range: 'B500000:B1048576', kind: 'blank', style: { fill: '#0000ff' } },
      { range: 'B2:B9', kind: 'dup', style: { color: '#9c0006' } }
    ],
    validations: [{ range: 'C2:C1048576', kind: 'list', items: ['Yes', 'No'] }]
  }]
  model.importTabs(doc, { tabs, names: [{ name: 'Everything', tab: 0, range: 'A1:A1048576' }] })
  const tab = model.tabIds(doc)[0]
  const t = model.tabMap(doc, tab)
  const rows = t.get('rows').length
  const cols = t.get('cols').length
  assert.ok(rows < 1000, 'the tab did not grow (' + rows + ' rows)')
  assert.ok(cols < 100, 'the tab did not grow (' + cols + ' columns)')
  const ranges = model.getCondFormats(doc, tab).map((r) => r.range).sort()
  assert.equal(ranges.length, 3, 'the rule starting past the end is left out')
  assert.ok(ranges.includes('D24:D' + rows), ranges.join(' '))
  assert.ok(ranges.includes('B2:B9'), 'a range inside the tab is kept as it was')
  assert.equal(model.getValidations(doc, tab).length, 1)
  assert.equal(model.getValidations(doc, tab)[0].range, 'C2:C' + rows)
  assert.equal(model.getNames(doc).length, 1)
  assert.equal(model.getNames(doc)[0].range.replace(/\$/g, ''), 'A1:A' + rows)
})
