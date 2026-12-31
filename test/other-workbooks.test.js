// Formulas that read another workbook: the import keeps the value the file
// has saved for them, since PearOffice cannot open the other file.

const test = require('node:test')
const assert = require('node:assert/strict')
const XLSX = require('xlsx/dist/xlsx.mini.min.js')
const fflate = require('fflate')
const model = require('../src/sheet/sheetModel')
const { evaluateSheet } = require('../src/sheet/formula')
const { workbookToTabs, READ_OPTIONS } = require('../src/sheet/xlsxMap')
const { fromOds, fixOdsWorkbook } = require('../src/sheet/odsFormula')

// cells: { A1: [type, saved value, formula, array range] }. Goes through a
// real file, then into a sheet.
function importCells (cells) {
  const ws = { '!ref': 'A1:H40' }
  for (const [at, [t, v, f, F]] of Object.entries(cells)) ws[at] = { t, v, ...(f ? { f } : {}), ...(F ? { F } : {}) }
  const bytes = XLSX.write({ SheetNames: ['Sheet1'], Sheets: { Sheet1: ws } }, { type: 'array', bookType: 'xlsx' })
  return open(XLSX.read(bytes, { type: 'array', ...READ_OPTIONS }))
}

function open (wb) {
  const payload = workbookToTabs(XLSX, wb)
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Back' })
  model.importTabs(doc, payload)
  const tab = model.tabIds(doc)[0]
  const values = evaluateSheet(doc).get(tab)
  const pos = (at) => { const { r, c } = XLSX.utils.decode_cell(at); return [r + 1, c + 1] }
  return {
    otherFiles: payload.otherFiles,
    input: (at) => model.getInput(doc, tab, ...pos(at)),
    value: (at) => { const v = values.get(pos(at).join(',')); return v ? v.error || v.value : null }
  }
}

test('a cell that reads another workbook keeps its saved value', () => {
  const s = importCells({
    A1: ['n', 100, '[1]Prices!B4'],
    A2: ['n', 20.5, "'[1]Last year'!$C$7"],
    A3: ['n', 7, "SUM('[Book two.xlsx]It''s here'!A1:B9)"],
    A4: ['n', 5, '[2]!Rate'],
    // The other file has a tab of the same name as this one.
    A5: ['n', 3, '[1]Sheet1!A1'],
    A6: ['n', 135.5, 'SUM(A1:A5)'],
    B1: ['s', 'Pears', '[1]Prices!A4'],
    B2: ['s', '007', '[1]Prices!A5'],
    B3: ['b', true, '[1]Prices!A6'],
    B4: ['s', '', 'IF([1]Prices!A7="","",[1]Prices!A7)'],
    B5: ['b', true, 'B4>=5']
  })
  assert.equal(s.otherFiles, 9)
  assert.deepEqual(['A1', 'A2', 'A3', 'A4', 'A5'].map(s.input), ['100', '20.5', '7', '5', '3'])
  assert.equal(s.input('A6'), '=SUM(A1:A5)')
  assert.equal(s.value('A6'), 135.5)
  assert.equal(s.value('B1'), 'Pears')
  assert.equal(s.value('B2'), '007')
  assert.equal(s.value('B3'), true)
  // An empty text is a text, as it was in the file.
  assert.equal(s.value('B4'), '')
  assert.equal(s.value('B5'), true)
})

test('a formula that also uses cells of its own file keeps its saved value', () => {
  const s = importCells({ A1: ['n', 2], A2: ['n', 40, 'VLOOKUP(A1,[1]Prices!$A$1:$B$9,2,FALSE)*A1'] })
  assert.equal(s.input('A2'), '40')
  assert.equal(s.otherFiles, 1)
})

test('every cell of an array formula that reads another workbook keeps its value', () => {
  const s = importCells({ A1: ['n', 1, '[1]Prices!A1:A3', 'A1:A3'], A2: ['n', 2], A3: ['s', ''], A4: ['n', 3, 'SUM(A1:A3)'] })
  assert.deepEqual(['A1', 'A2', 'A3'].map(s.value), [1, 2, ''])
  assert.equal(s.value('A4'), 3)
  assert.equal(s.otherFiles, 3)
})

test('without a saved value, and with a saved error, the formula stays', () => {
  const s = importCells({ A1: ['e', 0x17, "'[1]My prices'!B4"] })
  assert.match(s.input('A1'), /^=/)
  assert.equal(s.value('A1'), '#REF!')
  assert.equal(s.otherFiles, 0)
})

test('brackets that name no other workbook change nothing', () => {
  const s = importCells({
    A1: ['n', 1],
    A2: ['s', '[1]Sheet1!A1', '"[1]Sheet1!A1"'],
    A3: ['s', "'[1]a'!b", '"\'[1]a\'!"&"b"'],
    A4: ['n', 9, 'SUM(Table1[Amount])+Sheet1!A1'],
    A5: ['n', 9, 'Table1[[#This Row],[Amount]]*A1']
  })
  assert.equal(s.otherFiles, 0)
  for (const at of ['A2', 'A3', 'A4', 'A5']) assert.match(s.input(at), /^=/)
})

test('.ods: a cell that reads another file keeps its saved value', () => {
  assert.equal(fromOds("of:=['file:///C:/Money/Last%20year.ods'#$'My sheet'.$B$2:.$C$9]"), "'[Last%20year.ods]My sheet'!$B$2:$C$9")
  assert.equal(fromOds("of:=['../rates.ods'#$Rates.A1]*[.A2]"), "'[rates.ods]Rates'!A1*A2")
  assert.equal(fromOds("of:=[$'It''s'.A1]"), "'It''s'!A1")

  const link = (at) => "of:=['file:///C:/Money/rates.ods'#$Rates." + at + ']'
  const cell = (f, type, value, text) => '<table:table-cell' + (f ? ' table:formula="' + f.replace(/'/g, '&apos;').replace(/"/g, '&quot;') + '"' : '') + ' office:value-type="' + type + '" ' + value + '>' + (text === '' ? '' : '<text:p>' + text + '</text:p>') + '</table:table-cell>'
  const rows = [
    cell(link('A1'), 'float', 'office:value="1.5"', '1.5'),
    cell(link('A2'), 'string', 'office:string-value="Pears"', 'Pears'),
    cell(link('A3'), 'string', 'office:string-value=""', ''),
    cell('of:=SUM([.A1:.A3])', 'float', 'office:value="1.5"', '1.5')
  ].map((x) => '<table:table-row>' + x + '</table:table-row>').join('')
  const ns = ['office', 'table', 'text'].map((n) => 'xmlns:' + n + '="urn:oasis:names:tc:opendocument:xmlns:' + n + ':1.0"').join(' ')
  const bytes = fflate.zipSync({
    mimetype: fflate.strToU8('application/vnd.oasis.opendocument.spreadsheet'),
    'META-INF/manifest.xml': fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>'),
    'styles.xml': fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + ns + '/>'),
    'content.xml': fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + ns + '><office:body><office:spreadsheet><table:table table:name="Sheet1">' + rows + '</table:table></office:spreadsheet></office:body></office:document-content>')
  })
  const s = open(fixOdsWorkbook(XLSX, fflate, XLSX.read(bytes, { type: 'array', ...READ_OPTIONS }), bytes))
  assert.equal(s.otherFiles, 3)
  assert.deepEqual(['A1', 'A2', 'A3', 'A4'].map(s.value), [1.5, 'Pears', '', 1.5])
  assert.equal(s.input('A4'), '=SUM(A1:A3)')
})
