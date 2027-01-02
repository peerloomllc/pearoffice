// Implicit intersection (`@`) and legacy Excel imports
// (proposals/2027-01-01-implicit-intersection.md).

const test = require('node:test')
const assert = require('node:assert/strict')
const XLSX = require('xlsx')
const model = require('../src/sheet/sheetModel')
const { evaluateSheet } = require('../src/sheet/formula')
const { givesOneValue } = require('../src/sheet/formula/oneValue')
const { workbookToTabs, toFile, fromFile } = require('../src/sheet/xlsxMap')

function evalCells (cells, names = []) {
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Test' })
  const tab = model.tabIds(doc)[0]
  for (const [r, c, input] of cells) model.setCell(doc, tab, r, c, input)
  for (const n of names) model.setName(doc, n.name, tab, n.range)
  const values = evaluateSheet(doc).get(tab)
  const out = {}
  for (const [k, v] of values) out[k] = v.error ? v.error : v.value
  return out
}

test('implicit intersection (@) picks the same-row or same-column cell', () => {
  const out = evalCells([
    [1, 1, '10'], [2, 1, '20'], [3, 1, '30'],
    [1, 2, '15'], [2, 2, '15'], [3, 2, '15'],
    // Single-column range and named column
    [1, 3, '=IF(@A1:A3<=B1,1,2)'],
    [2, 3, '=IF(@A1:A3<=B2,1,2)'],
    [3, 3, '=IF(@DATES<=B3,1,2)'],
    // Whole column ($A:$A) and unary minus
    [2, 4, '=@$A:$A'],
    [2, 5, '=-@A1:A3'],
    // Out of range and 2D range give #VALUE!
    [5, 3, '=@A1:A3'],
    [2, 6, '=@A1:B3'],
    // Single-row range takes same column
    [6, 1, '100'], [6, 2, '200'], [6, 3, '300'],
    [7, 2, '=@A6:C6'],
    [7, 5, '=@A6:C6'],
    // Calculated array takes top-left element
    [1, 7, '=@(A1:A3*2)'],
    [2, 7, '=@{7;8;9}'],
    // Scalar and error pass through
    [3, 7, '=@5']
  ], [{ name: 'DATES', range: 'A1:A3' }])

  assert.equal(out['1,3'], 1)
  assert.equal(out['2,3'], 2)
  assert.equal(out['3,3'], 2)
  assert.equal(out['2,4'], 20)
  assert.equal(out['2,5'], -20)
  assert.equal(out['5,3'], '#VALUE!')
  assert.equal(out['2,6'], '#VALUE!')
  assert.equal(out['7,2'], 200)
  assert.equal(out['7,5'], '#VALUE!')
  assert.equal(out['1,7'], 20)
  assert.equal(out['2,7'], 7)
  assert.equal(out['3,7'], 5)
})

test('implicit intersection works across tabs using the formula row', () => {
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Test' })
  const tab1 = model.tabIds(doc)[0]
  const { id: tab2 } = model.addTab(doc, 'Data')
  model.setCell(doc, tab2, 1, 1, '1')
  model.setCell(doc, tab2, 2, 1, '2')
  model.setCell(doc, tab2, 3, 1, '3')
  model.setCell(doc, tab1, 2, 1, '=@Data!A:A')
  model.setCell(doc, tab1, 3, 2, '=IF(@Data!A1:A3<=2,10,20)')
  const values = evaluateSheet(doc).get(tab1)
  assert.equal(values.get('2,1').value, 2)
  assert.equal(values.get('3,2').value, 20)
})

test('givesOneValue treats @ expressions as single-value', () => {
  assert.equal(givesOneValue('=IF(@DATES<=B1,1,2)'), true)
  assert.equal(givesOneValue('=@A:A'), true)
  assert.equal(givesOneValue('=@A1:A9'), true)
  assert.equal(givesOneValue('=@Sheet2!A:A'), true)
  assert.equal(givesOneValue('=@(A1:A3*2)'), true)
  assert.equal(givesOneValue('=@UPPER(A1:A3)'), true)
  assert.equal(givesOneValue('=IF(DATES<=B1,1,2)'), false)
})

test('toFile and fromFile round-trip _xlfn.SINGLE', () => {
  assert.equal(fromFile('_xlfn.SINGLE(DATES)'), '@DATES')
  assert.equal(fromFile('_xlfn.SINGLE(Sheet2!A:A)'), '@Sheet2!A:A')
  assert.equal(fromFile('_xlfn.SINGLE(A1:A3*2)'), '@(A1:A3*2)')
  assert.equal(fromFile('_xlfn.SINGLE(IF(A1:A3>0,1,2))'), '@(IF(A1:A3>0,1,2))')
  assert.equal(fromFile('_xlfn.SINGLE(_xlfn.ANCHORARRAY(A2))'), '@A2#')
  assert.equal(toFile('@DATES'), '_xlfn.SINGLE(DATES)')
  assert.equal(toFile('@Sheet2!A:A'), '_xlfn.SINGLE(Sheet2!A:A)')
  assert.equal(toFile('@(A1:A3*2)'), '_xlfn.SINGLE(A1:A3*2)')
  assert.equal(toFile('@UPPER(A1:A3)'), '_xlfn.SINGLE(UPPER(A1:A3))')
  assert.equal(toFile('@A2#'), '_xlfn.SINGLE(_xlfn.ANCHORARRAY(A2))')
  assert.equal(fromFile(toFile('=IF(@DATES<=B1,1,2)')), '=IF(@DATES<=B1,1,2)')
})

test('workbookToTabs inserts @ on non-array Excel imports and skips array and range contexts', () => {
  const wb = XLSX.utils.book_new()
  const ws = {
    A1: { t: 'n', v: 1 },
    A2: { t: 'n', v: 2 },
    B1: { t: 'n', v: 1 },
    C1: { t: 'n', v: 1, f: 'IF(DATES<=B1,1,2)' },
    C2: { t: 's', v: 'X', f: 'UPPER(A1:A2)' },
    C3: { t: 'n', v: 2, f: 'A:A+1' },
    C4: { t: 'n', v: 1, f: 'DATES' },
    C5: { t: 'n', v: 1, f: 'IF(Sheet2!A:A<=B1,1,2)' },
    C6: { t: 'n', v: 1, f: 'IF(_xlfn.SINGLE(DATES)<=B1,1,2)' },
    // Range-taking and excluded array contexts stay untouched.
    D1: { t: 'n', v: 3, f: 'SUM(A:A)' },
    D2: { t: 'n', v: 1, f: 'COUNTIF(DATES,B1)' },
    D3: { t: 'n', v: 1, f: 'VLOOKUP(B1,A:B,2,FALSE)' },
    D4: { t: 'n', v: 1, f: 'SUMPRODUCT((A:A="x")*B:B)' },
    D5: { t: 'n', v: 1, f: 'LOOKUP(2,1/(A:A<>""),B:B)' },
    D6: { t: 'n', v: 1, f: 'AGGREGATE(15,6,ROW(A:A)/(A:A>0),1)' },
    // Single-cell and 2D names never get @.
    E1: { t: 'n', v: 2, f: 'TAX+1' },
    E2: { t: 'n', v: 2, f: 'GRID+1' },
    // Sheet-local name is ignored.
    E3: { t: 'n', v: 2, f: 'LOCALCOL+1' },
    // Dynamic array (cell.D) and CSE array (cell.F) stay untouched.
    F1: { t: 'n', v: 1, f: 'UPPER(A1:A2)', F: 'F1:F2', D: true },
    G1: { t: 'n', v: 1, f: 'A1:A2+1', F: 'G1:G2' },
    '!ref': 'A1:G2'
  }
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  wb.Workbook = {
    Names: [
      { Name: 'DATES', Ref: 'Sheet1!$A:$A' },
      { Name: 'TAX', Ref: 'Sheet1!$B$1' },
      { Name: 'GRID', Ref: 'Sheet1!$A$1:$B$2' },
      { Name: 'LOCALCOL', Ref: 'Sheet1!$A:$A', Sheet: 0 }
    ]
  }
  const { tabs } = workbookToTabs(XLSX, wb)
  const byCell = Object.fromEntries(tabs[0].cells.map(([r, c, input]) => [XLSX.utils.encode_cell({ r: r - 1, c: c - 1 }), input]))
  assert.equal(byCell.C1, '=IF(@DATES<=B1,1,2)')
  assert.equal(byCell.C2, '=UPPER(@A1:A2)')
  assert.equal(byCell.C3, '=@A:A+1')
  assert.equal(byCell.C4, '=@DATES')
  assert.equal(byCell.C5, '=IF(@Sheet2!A:A<=B1,1,2)')
  assert.equal(byCell.C6, '=IF(@DATES<=B1,1,2)')
  assert.equal(byCell.D1, '=SUM(A:A)')
  assert.equal(byCell.D2, '=COUNTIF(DATES,B1)')
  assert.equal(byCell.D3, '=VLOOKUP(B1,A:B,2,FALSE)')
  assert.equal(byCell.D4, '=SUMPRODUCT((A:A="x")*B:B)')
  assert.equal(byCell.D5, '=LOOKUP(2,1/(A:A<>""),B:B)')
  assert.equal(byCell.D6, '=AGGREGATE(15,6,ROW(A:A)/(A:A>0),1)')
  assert.equal(byCell.E1, '=TAX+1')
  assert.equal(byCell.E2, '=GRID+1')
  assert.equal(byCell.E3, '=LOCALCOL+1')
  assert.equal(byCell.F1, '=UPPER(A1:A2)')
  assert.equal(byCell.G1, '=A1:A2+1')
})

test('implicit intersection over a whole column stays single-cell and fast', () => {
  const cells = []
  for (let r = 1; r <= 50; r++) cells.push([r, 1, String(r)])
  for (let r = 1; r <= 50; r++) cells.push([r, 2, '=IF(@DATES<=25,1,2)'])
  cells.push([25, 3, '=IF(@A:A<=25,1,2)'])
  cells.push([26, 3, '=IF(@A:A<=25,1,2)'])
  const out = evalCells(cells, [{ name: 'DATES', range: 'A1:A50' }])
  assert.equal(out['1,2'], 1)
  assert.equal(out['25,2'], 1)
  assert.equal(out['26,2'], 2)
  assert.equal(out['50,2'], 2)
  assert.equal(out['25,3'], 1)
  assert.equal(out['26,3'], 2)
})
