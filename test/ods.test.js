// .ods (OpenDocument, LibreOffice and OpenOffice): a sheet goes out and comes
// back with its values, formulas and tabs, and LibreOffice computes the same
// answers from the file we write.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const XLSX = require('xlsx/dist/xlsx.mini.min.js')
const fflate = require('fflate')
const model = require('../src/sheet/sheetModel')
const { evaluateSheet } = require('../src/sheet/formula')
const { workbookToTabs, odsBytes, workbookBytes, READ_OPTIONS } = require('../src/sheet/xlsxMap')
const { toOds, fromOds, fixOdsWorkbook } = require('../src/sheet/odsFormula')
const { toFile, fromFile } = require('../src/sheet/xlsxMap')
const { FUNCTIONS } = require('../src/sheet/formula/catalog')
const { OLDER } = require('../src/sheet/formula/older')

function dump (doc) {
  const values = evaluateSheet(doc)
  return {
    title: model.title(doc),
    tabs: model.tabIds(doc).map((id) => {
      const cells = []
      for (const [key, v] of values.get(id)) {
        const [row, col] = key.split(',').map(Number)
        cells.push({ row, col, input: v.from ? undefined : model.getInput(doc, id, row, col), value: v.error ? null : v.value, error: v.error, fmt: model.getFormat(doc, id, row, col) })
      }
      return { name: model.tabMap(doc, id).get('name'), cells, widths: {} }
    })
  }
}

function budget () {
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Budget' })
  const main = model.tabIds(doc)[0]
  model.renameTab(doc, main, 'Monthly')
  const { id: other } = model.addTab(doc, 'Rates & fees')
  model.setCells(doc, main, 1, 1, [['Item', 'Cost'], ['Rent', '1200'], ['Food', '450.5'], ['Total', '=SUM(B2:B3)'], ['Fee', "='Rates & fees'!A1*B4"], ['Code', "'007"], ['Flag', 'TRUE'],
    ['Label', '=IF(B4>1000,"big, really","small")'], ['Fixed', '=SUM($B$2:B3)*2'], ['Look', "=VLOOKUP(\"Rent\",A2:B3,2,FALSE)"]])
  model.setCell(doc, other, 1, 1, '0.02')
  return doc
}

function importBytes (bytes) {
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Back' })
  model.importTabs(doc, workbookToTabs(XLSX, fixOdsWorkbook(XLSX, fflate, XLSX.read(bytes, { type: 'array', ...READ_OPTIONS }), bytes)))
  return doc
}

test('a sheet survives export to .ods and import back', () => {
  const doc = importBytes(odsBytes(XLSX, fflate, dump(budget())))
  const [m, o] = model.tabIds(doc)
  const v = evaluateSheet(doc)
  assert.equal(model.tabMap(doc, m).get('name'), 'Monthly')
  assert.equal(model.tabMap(doc, o).get('name'), 'Rates & fees')
  assert.equal(model.getInput(doc, m, 4, 2), '=SUM(B2:B3)')
  assert.equal(v.get(m).get('4,2').value, 1650.5)
  assert.equal(model.getInput(doc, m, 5, 2), "='Rates & fees'!A1*B4")
  assert.equal(v.get(m).get('5,2').value, 33.01)
  assert.equal(v.get(m).get('6,2').value, '007', 'text that looks like a number stays text')
  assert.equal(v.get(m).get('7,2').value, true)
  assert.equal(model.getInput(doc, m, 8, 2), '=IF(B4>1000,"big, really","small")', 'commas in text stay commas')
  assert.equal(v.get(m).get('8,2').value, 'big, really')
  assert.equal(model.getInput(doc, m, 9, 2), '=SUM($B$2:B3)*2', '$ signs kept')
  assert.equal(v.get(m).get('10,2').value, 1200)
})

test('formulas convert to OpenFormula and back', () => {
  const cases = [
    ['IF(B1>1,"x,y","z")', 'of:=IF([.B1]>1;"x,y";"z")'],
    ["SUM('Rates & fees'!A1:A3)", "of:=SUM([$'Rates & fees'.A1:.A3])"],
    ['SUM($B$1:B2)', 'of:=SUM([.$B$1:.B2])'],
    ["VLOOKUP(A1,'Tab'!A:B,2,FALSE)", "of:=VLOOKUP([.A1];[$'Tab'.A:.B];2;FALSE())"],
    ['SUM(1:2)', 'of:=SUM([.1:.2])'],
    ['SUM({1,2;3,4})', 'of:=SUM({1;2|3;4})'],
    ['LOG10(100)+1.5E3', 'of:=LOG10(100)+1.5E3'],
    ['_xlfn.XLOOKUP(1,B1:B3,C1:C3)', 'of:=COM.MICROSOFT.XLOOKUP(1;[.B1:.B3];[.C1:.C3])']
  ]
  for (const [xlsx, ods] of cases) assert.equal(toOds(xlsx), ods)
  assert.equal(fromOds("of:=SUM([$'Rates & fees'.A1:.A3])"), "SUM('Rates & fees'!A1:A3)")
  assert.equal(fromOds('of:=SUM([$Sheet2.A1:.A3])'), 'SUM(Sheet2!A1:A3)')
  assert.equal(fromOds('of:=COM.MICROSOFT.LET(_xlpm.x;1;_xlpm.x+1)'), 'LET(x,1,x+1)')
  assert.equal(fromOds('of:=IF(TRUE();1;2)'), 'IF(TRUE,1,2)')
  assert.equal(fromOds('of:=[.A1]+[#REF!]'), 'A1+#REF!')
})

const soffice = (() => { try { execFileSync('soffice', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()

test('LibreOffice reads our .ods and computes the same totals, and we read its .ods', { skip: !soffice && 'needs soffice' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-ods-'))
  try {
    const ours = path.join(dir, 'ours.ods')
    fs.writeFileSync(ours, odsBytes(XLSX, fflate, dump(budget())))
    // LibreOffice opens it and saves it again as its own .ods (it recalculates).
    const out = path.join(dir, 'lo')
    execFileSync('soffice', ['--headless', '-env:UserInstallation=file://' + path.join(dir, 'profile'), '--convert-to', 'ods', '--outdir', out, ours], { stdio: 'ignore', timeout: 120000 })
    const doc = importBytes(fs.readFileSync(path.join(out, 'ours.ods')))
    const [m] = model.tabIds(doc)
    const v = evaluateSheet(doc)
    assert.equal(model.getInput(doc, m, 4, 2), '=SUM(B2:B3)')
    assert.equal(v.get(m).get('4,2').value, 1650.5)
    assert.equal(v.get(m).get('5,2').value, 33.01)
    // What LibreOffice itself computed, from the cached values in its file.
    const wb = XLSX.read(fs.readFileSync(path.join(out, 'ours.ods')), { type: 'array' })
    assert.equal(wb.Sheets[wb.SheetNames[0]].B4.v, 1650.5)
    assert.equal(wb.Sheets[wb.SheetNames[0]].B5.v, 33.01)
    assert.equal(wb.Sheets[wb.SheetNames[0]].B8.v, 'big, really')
    assert.equal(wb.Sheets[wb.SheetNames[0]].B9.v, 3301)
    assert.equal(wb.Sheets[wb.SheetNames[0]].B10.v, 1200)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const NAMES = [...FUNCTIONS.map((f) => f.name).filter((n) => n !== 'ANCHORARRAY'), ...Object.keys(OLDER), 'TDIST']

test('every function name goes out and comes back the same', () => {
  for (const name of NAMES) {
    assert.equal(fromFile(toFile(name + '(1)')), name + '(1)')
    assert.equal(fromOds(toOds(toFile(name + '(1)'))), name + '(1)')
  }
  assert.equal(toFile('NORM.DIST(1,0,1,TRUE)&"IFS(1)"'), '_xlfn.NORM.DIST(1,0,1,TRUE)&"IFS(1)"')
  assert.equal(toFile('NETWORKDAYS.INTL(1,2)+STDEV(A1:A3)+IFERROR(1,2)'), 'NETWORKDAYS.INTL(1,2)+STDEV(A1:A3)+IFERROR(1,2)')
  assert.equal(toOds('CHIDIST(3,2)+_xlfn.F.DIST(1,2,3,TRUE)'), 'of:=LEGACY.CHIDIST(3;2)+FDIST(1;2;3;TRUE())')
  assert.equal(fromOds('of:=LEGACY.FDIST(1;2;3)+FDIST(1;2;3;TRUE())'), 'FDIST(1,2,3)+F.DIST(1,2,3,TRUE)')
})

test('LibreOffice knows the functions in our .ods and .xlsx', { skip: !soffice && 'needs soffice' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-names-'))
  // Names it does not know in these files; the second lot it takes only
  // without the mark that Excel needs.
  const strange = /^(BAHTTEXT|DBCS)$/
  const strangeXlsx = /^(BINOM\.DIST\.RANGE|IM(SINH|COSH|TAN|COT|SECH?|CSCH?))$/
  const cells = NAMES.map((name, i) => ({ row: i + 1, col: 1, input: '=' + name + (/^(NOW|TODAY|PI|RAND|NA|TRUE|FALSE)$/.test(name) ? '()' : '(1)'), value: 1, fmt: {} }))
  const file = { title: 'Names', names: [], tabs: [{ name: 'S', widths: {}, charts: [], cells }] }
  try {
    for (const [ext, bytes] of [['ods', odsBytes(XLSX, fflate, file)], ['xlsx', workbookBytes(XLSX, fflate, file)]]) {
      fs.writeFileSync(path.join(dir, 'names.' + ext), bytes)
      execFileSync('soffice', ['--headless', '-env:UserInstallation=file://' + path.join(dir, 'profile'), '--convert-to', 'fods', '--outdir', dir, path.join(dir, 'names.' + ext)], { stdio: 'ignore', timeout: 120000 })
      // One it does not know is kept in small letters.
      const read = [...fs.readFileSync(path.join(dir, 'names.fods'), 'utf8').matchAll(/table:formula="of:=([^"(]*)\(/g)].map((m) => m[1])
      assert.equal(read.length, NAMES.length)
      assert.deepEqual(NAMES.filter((name, i) => /[a-z]/.test(read[i]) && !strange.test(name) && !(ext === 'xlsx' && strangeXlsx.test(name))), [], ext)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('LibreOffice compares text in our .ods as PearOffice does', { skip: !soffice && 'needs soffice' }, () => {
  const formulas = ['=COUNTIF(A2:A7,"a*")', '=COUNTIF(A2:A7,"a?c")', '=COUNTIF(A2:A7,"a~*c")', '=COUNTIF(A2:A7,"a.c")', '=COUNTIF(A2:A7,"[ab].*")', '=COUNTIF(A2:A7,"pie")',
    '=SUMIF(A2:A7,"*PIE",B2:B7)', '=MATCH("a?c",A2:A7,0)', '=VLOOKUP("b*",A2:B7,2,FALSE)', '=SEARCH("p?e","an apple")',
    '="a"="A"', '=A2=A4', '=IF("Yes"="YES",1,2)', '=SUMPRODUCT((A2:A7="apple")*1)', '=EXACT("a","A")', '=SUM(Cost)']
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Text' })
  const tab = model.tabIds(doc)[0]
  model.setCells(doc, tab, 1, 1, [['Name', 'Cost'], ...['Apple', 'apple pie', 'APPLE', 'abc', 'a*c', 'b(1)'].map((t, i) => [t, String(i + 1)])])
  model.setCells(doc, tab, 1, 4, formulas.map((f) => [f]))
  const shown = (v) => v.error || v.value
  const ours = evaluateSheet(doc).get(tab)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-odst-'))
  try {
    // Without our answers in the file LibreOffice works them out.
    const file = dump(doc)
    for (const c of file.tabs[0].cells) if (c.col === 4) Object.assign(c, { value: null, error: undefined })
    fs.writeFileSync(path.join(dir, 'text.ods'), odsBytes(XLSX, fflate, file))
    execFileSync('soffice', ['--headless', '-env:UserInstallation=file://' + path.join(dir, 'profile'), '--convert-to', 'xlsx', '--outdir', dir, path.join(dir, 'text.ods')], { stdio: 'ignore', timeout: 120000 })
    const ws = XLSX.read(fs.readFileSync(path.join(dir, 'text.xlsx')), { type: 'array' }).Sheets.Sheet1
    assert.deepEqual(formulas.map((f, i) => [f, ws['D' + (i + 1)].t === 'e' ? ws['D' + (i + 1)].w : ws['D' + (i + 1)].v]), formulas.map((f, i) => [f, shown(ours.get((i + 1) + ',4'))]))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('named ranges in an .ods come in', () => {
  const named = (name, at) => '<table:named-range table:name="' + name + '" table:base-cell-address="$S.$A$1" table:cell-range-address="' + at + '"/>'
  const row = (cells) => '<table:table-row>' + cells + '</table:table-row>'
  const n = (v) => '<table:table-cell office:value-type="float" office:value="' + v + '"><text:p>' + v + '</text:p></table:table-cell>'
  const f = (formula) => '<table:table-cell table:formula="of:=' + formula + '" office:value-type="float" office:value="0"/>'
  const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3"><office:body><office:spreadsheet>' +
    '<table:table table:name="Bob\'s &amp; co">' + row(n(3) + f('SUM(costs)')) + row(n(4) + f('rate*2')) + '<table:named-expressions>' + named('onlyhere', "$'Bob''s &amp; co'.$A$1") + '</table:named-expressions></table:table>' +
    '<table:table table:name="S">' + row(n(5)) + '</table:table>' +
    '<table:named-expressions>' + named('costs', "$'Bob''s &amp; co'.$A$1:.$A$2") + named('rate', '$S.$A$1') + named('gone', '$S.#REF!') +
    '<table:named-expression table:name="sum" table:base-cell-address="$S.$A$1" table:expression="1+2"/></table:named-expressions>' +
    '</office:spreadsheet></office:body></office:document-content>'
  const doc = importBytes(fflate.zipSync({ mimetype: fflate.strToU8('application/vnd.oasis.opendocument.spreadsheet'), 'content.xml': fflate.strToU8(content),
    'styles.xml': fflate.strToU8('<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"/>'),
    'META-INF/manifest.xml': fflate.strToU8('<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>') }))
  assert.deepEqual([...doc.getMap('names').values()].map((x) => x.name).sort(), ['costs', 'rate'])
  const values = evaluateSheet(doc).get(model.tabIds(doc)[0])
  assert.deepEqual([values.get('1,2').value, values.get('2,2').value], [7, 10])
})

// Charts (src/sheet/odsCharts.js).
const { chartsFromOdsBytes } = require('../src/sheet/odsCharts')
function chartDump () {
  const resolved = { categories: ['Jan', 'Feb'], series: [{ name: 'Rent', values: [1200, 1250] }, { name: 'Food', values: [400, 300] }] }
  const cells = [['Month', 'Rent', 'Food'], ['Jan', 1200, 400], ['Feb', 1250, 300]].flatMap((line, r) => line.map((v, c) => ({ row: r + 1, col: c + 1, input: String(v), value: v, fmt: {} })))
  const types = ['column', 'bar', 'line', 'area', 'pie', 'doughnut', 'scatter', 'radar', 'combo']
  const charts = types.map((type, i) => ({
    id: 'c' + i, type, data: 'A1:C3', seriesIn: 'columns', labels: { row: true, col: true }, legend: i % 2 ? 'right' : 'bottom',
    title: 'Chart ' + type, xTitle: type === 'pie' || type === 'doughnut' ? undefined : 'Month', yTitle: type === 'pie' || type === 'doughnut' ? undefined : 'Cost',
    stacked: type === 'area' || undefined, dataLabels: type === 'pie' || undefined, lineSeries: type === 'combo' ? [1] : undefined, secondAxis: type === 'combo' ? [1] : undefined,
    anchor: { row: 5 + i * 16, col: 2, dx: 3, dy: 4 }, size: { w: 480, h: 300 }, resolved
  }))
  return { title: 'Charts', tabs: [{ name: 'Data & more', cells, widths: {}, charts }] }
}
const expected = (c) => {
  const out = { type: c.type, data: c.data, seriesIn: c.seriesIn, labels: c.labels, title: c.title, legend: c.legend }
  if (c.stacked) out.stacked = true
  if (c.dataLabels) out.dataLabels = true
  if (c.lineSeries) { out.lineSeries = c.lineSeries; out.secondAxis = c.secondAxis }
  if (c.xTitle) out.xTitle = c.xTitle
  if (c.yTitle) out.yTitle = c.yTitle
  return out
}
const pick = (c) => { const o = { ...c }; delete o.anchor; delete o.size; return o }

test('charts go out to .ods and come back', () => {
  const dump = chartDump()
  const back = chartsFromOdsBytes(odsBytes(XLSX, fflate, dump), fflate, ['Data & more'])[0]
  assert.equal(back.length, 9)
  dump.tabs[0].charts.forEach((c, i) => {
    assert.deepEqual(pick(back[i]), expected(c), c.type)
    assert.deepEqual(back[i].anchor, c.anchor, c.type + ' anchor')
    assert.deepEqual(back[i].size, c.size, c.type + ' size')
  })
})

test('LibreOffice keeps our charts, and we read its file back', { skip: !soffice && 'needs soffice' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-odsc-'))
  try {
    const ours = path.join(dir, 'charts.ods')
    fs.writeFileSync(ours, odsBytes(XLSX, fflate, chartDump()))
    const out = path.join(dir, 'lo')
    execFileSync('soffice', ['--headless', '-env:UserInstallation=file://' + path.join(dir, 'profile'), '--convert-to', 'ods', '--outdir', out, ours], { stdio: 'ignore', timeout: 120000 })
    const back = chartsFromOdsBytes(fs.readFileSync(path.join(out, 'charts.ods')), fflate, ['Data & more'])[0]
    const dump = chartDump()
    assert.equal(back.length, 9, 'LibreOffice kept all nine charts')
    dump.tabs[0].charts.forEach((c, i) => {
      assert.deepEqual(pick(back[i]), expected(c), c.type)
      assert.deepEqual(back[i].anchor, c.anchor, c.type + ' anchor')
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// Looks (src/sheet/odsStyles.js).
const { stylesFromOdsBytes } = require('../src/sheet/odsStyles')
function looksDump () {
  const f = {
    '1,1': { b: true, fill: '#ffcc00', bb: 'medium:#cc0000' },
    '1,2': { i: true, u: true, align: 'center' },
    '2,1': { s: true, size: 14, font: 'serif', color: '#2f7d8c' },
    '2,2': { align: 'right', valign: 'top', wrap: true, bt: 'thin', bl: 'dashed', br: 'double', num: '$#,##0.00' },
    '3,1': { font: 'mono', valign: 'middle' },
    '7,3': { fill: '#e0e0ff' } // an empty cell with a fill
  }
  const values = { '1,1': 'Item', '1,2': 'Cost', '2,1': 'Rent', '2,2': 1200, '3,1': 'Code' }
  const cells = Object.keys(f).map((k) => {
    const [row, col] = k.split(',').map(Number)
    const v = values[k]
    return { row, col, input: v === undefined ? '' : String(v), value: v === undefined ? null : v, fmt: f[k] }
  })
  return { title: 'Looks', tabs: [{ name: 'Looks', cells, widths: { 1: 180 }, heights: { 2: 40 }, hidden: { rows: [5], cols: [4] }, freeze: { rows: 1, cols: 1 } }] }
}
function checkLooks (x) {
  const at = new Map(x.styles.map(([r, c, f]) => [r + ',' + c, f]))
  const want = looksDump().tabs[0].cells
  for (const c of want) {
    const f = { ...c.fmt }
    delete f.num
    assert.deepEqual(at.get(c.row + ',' + c.col), f, 'cell ' + c.row + ',' + c.col)
  }
  assert.equal(x.styles.length, want.length, 'no other cells styled')
  assert.equal(x.widths[1], 180)
  assert.equal(x.heights[2], 40)
  assert.deepEqual(x.hidden, { rows: [5], cols: [4] })
  assert.deepEqual(x.freeze, { rows: 1, cols: 1 })
}

test('cell looks, widths, heights, hidden rows and columns and frozen panes go out to .ods and come back', () => {
  checkLooks(stylesFromOdsBytes(odsBytes(XLSX, fflate, looksDump()), fflate, ['Looks'])[0])
})

test('LibreOffice keeps the looks, and we read its file back', { skip: !soffice && 'needs soffice' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-odss-'))
  try {
    const ours = path.join(dir, 'looks.ods')
    fs.writeFileSync(ours, odsBytes(XLSX, fflate, looksDump()))
    const out = path.join(dir, 'lo')
    execFileSync('soffice', ['--headless', '-env:UserInstallation=file://' + path.join(dir, 'profile'), '--convert-to', 'ods', '--outdir', out, ours], { stdio: 'ignore', timeout: 120000 })
    // A headless LibreOffice writes no view settings, so frozen panes are
    // not in its file (scripts/check-ods-view.py checks them with a view).
    checkLooks({ ...stylesFromOdsBytes(fs.readFileSync(path.join(out, 'looks.ods')), fflate, ['Looks'])[0], freeze: { rows: 1, cols: 1 } })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('an .xlsx that LibreOffice turns into .ods keeps its looks', { skip: !soffice && 'needs soffice' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-odsx-'))
  try {
    const xlsx = path.join(dir, 'looks.xlsx')
    fs.writeFileSync(xlsx, require('../src/sheet/xlsxMap').workbookBytes(XLSX, fflate, looksDump()))
    execFileSync('soffice', ['--headless', '-env:UserInstallation=file://' + path.join(dir, 'profile'), '--convert-to', 'ods', '--outdir', dir, xlsx], { stdio: 'ignore', timeout: 120000 })
    const x = stylesFromOdsBytes(fs.readFileSync(path.join(dir, 'looks.ods')), fflate, ['Looks'])[0]
    // The width went through .xlsx's character units on the way, which
    // LibreOffice measures in its own font; the height in points.
    assert.ok(x.widths[1] > 150, 'width ' + x.widths[1])
    assert.ok(Math.abs(x.heights[2] - 40) <= 2, 'height ' + x.heights[2])
    checkLooks({ ...x, widths: { 1: 180 }, heights: { 2: 40 }, freeze: { rows: 1, cols: 1 } })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// Colour rules, validation and filters (src/sheet/odsRules.js).
const { rulesFromOdsBytes } = require('../src/sheet/odsRules')
const ODS_RULES = [
  { range: 'A1:A9', kind: 'gt', a: '5', style: { fill: '#ffc7ce', color: '#9c0006' } },
  { range: 'B1:B9', kind: 'text', op: 'contains', text: 'x"y', style: { b: true } },
  { range: 'C1:C9', kind: 'date', period: 'thisWeek', style: { fill: '#c6efce', color: '#006100' } },
  { range: 'D1:D9', kind: 'top', n: 10, percent: true, style: { s: true, color: '#808080' } },
  { range: 'E1:E9', kind: 'scale', colors: ['#63be7b', '#ffeb84', '#f8696b'] },
  { range: 'F1:F9', kind: 'bar', color: '#638ec6' },
  { range: 'G1:G9', kind: 'between', a: 1, b: 5, style: { i: true } },
  { range: 'H1:H9', kind: 'below', style: { fill: '#ffc7ce', color: '#9c0006' } },
  { range: 'I1:I9', kind: 'blank', style: { fill: '#ffeb9c' } },
  { range: 'J1:J9', kind: 'eq', a: 'done', style: { b: true } },
  { range: 'K1:K9', kind: 'lt', a: '0', style: { color: '#ff0000' } },
  { range: 'L1:L9', kind: 'dup', style: { fill: '#ffc7ce' } },
  { range: 'M1:M9', kind: 'unique', style: { fill: '#c6efce' } },
  { range: 'N1:N9', kind: 'bottom', n: 3, percent: false, style: { b: true } },
  { range: 'O1:O9', kind: 'above', style: { fill: '#c6efce' } },
  { range: 'P1:P9', kind: 'notBlank', style: { i: true } },
  { range: 'Q1:Q9', kind: 'formula', formula: 'Q1>A1', style: { fill: '#ffeb9c' } },
  { range: 'R1:R9', kind: 'icons', set: '3traffic', reverse: true },
  { range: 'S1:S9', kind: 'text', op: 'begins', text: 'ab', style: { b: true } },
  { range: 'T1:T9', kind: 'text', op: 'notContains', text: 'zz', style: { b: true } },
  { range: 'U1:U9', kind: 'text', op: 'ends', text: 'q', style: { b: true } },
  { range: 'V1:V9', kind: 'date', period: 'last7', style: { b: true } },
  { range: 'W1:W9', kind: 'scale', colors: ['#ffffff', '#63be7b'] },
  { range: 'X1:X9', kind: 'icons', set: '5ratings', iconOnly: true }
]
const ODS_VALID = [
  { range: 'B2:B5', kind: 'list', items: ['a', 'b'], dropdown: true, onBad: 'stop' },
  { range: 'C2:C9', kind: 'whole', op: 'between', a: '1', b: '10', onBad: 'warn', message: '1 to 10' },
  { range: 'D2', kind: 'date', op: 'ge', a: '2026-01-01', onBad: 'stop' },
  { range: 'E2:E3', kind: 'list', source: 'G1:G4', dropdown: false, onBad: 'stop' },
  { range: 'F2', kind: 'decimal', op: 'gt', a: '1.5', onBad: 'stop' },
  { range: 'H2', kind: 'time', op: 'lt', a: '17:30', onBad: 'stop' },
  { range: 'I2', kind: 'length', op: 'le', a: '10', onBad: 'stop' },
  { range: 'J2', kind: 'whole', op: 'notBetween', a: '1', b: '3', onBad: 'stop' },
  { range: 'K2', kind: 'decimal', op: 'ne', a: '0', onBad: 'stop' }
]
const rulesDump = () => ({ title: 'Rules', tabs: [
  { name: 'A', cells: [{ row: 1, col: 1, input: 'x', value: 'x', fmt: {} }], widths: {}, condFormats: ODS_RULES },
  { name: 'V', cells: [{ row: 1, col: 1, input: 'x', value: 'x', fmt: {} }], widths: {}, validations: ODS_VALID }
] })
// LibreOffice has no reversed icon order, and reads no "icons only" from a
// .ods (it keeps it from an .xlsx).
const rulesBack = (loOpened) => ODS_RULES.map((r) => { const o = { ...r }; delete o.reverse; if (loOpened) delete o.iconOnly; return o })
function checkRules (back, loOpened) {
  assert.deepEqual(back[0].condFormats, rulesBack(loOpened))
  assert.deepEqual(back[1].validations, ODS_VALID)
}

test('colour rules and validation go out to .ods and come back', () => {
  checkRules(rulesFromOdsBytes(odsBytes(XLSX, fflate, rulesDump()), fflate, ['A', 'V']))
})

test('LibreOffice keeps the rules, and reads them from our .xlsx the same way', { skip: !soffice && 'needs soffice' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-odsr-'))
  try {
    const run = (file, to) => execFileSync('soffice', ['--headless', '-env:UserInstallation=file://' + path.join(dir, 'profile'), '--convert-to', to, '--outdir', path.join(dir, 'lo'), file], { stdio: 'ignore', timeout: 120000 })
    const ours = path.join(dir, 'rules.ods')
    fs.writeFileSync(ours, odsBytes(XLSX, fflate, rulesDump()))
    run(ours, 'ods')
    checkRules(rulesFromOdsBytes(fs.readFileSync(path.join(dir, 'lo', 'rules.ods')), fflate, ['A', 'V']), true)
    const xlsx = path.join(dir, 'fromxlsx.xlsx')
    fs.writeFileSync(xlsx, require('../src/sheet/xlsxMap').workbookBytes(XLSX, fflate, rulesDump()))
    run(xlsx, 'ods')
    checkRules(rulesFromOdsBytes(fs.readFileSync(path.join(dir, 'lo', 'fromxlsx.ods')), fflate, ['A', 'V']))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a filter in a LibreOffice file comes in', { skip: !soffice && 'needs soffice' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-odsf-'))
  try {
    const ws = XLSX.utils.aoa_to_sheet([['Item', 'Cost'], ['Rent', 1200], ['Food', 450]])
    ws['!autofilter'] = { ref: 'A1:B3' }
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Costs')
    const xlsx = path.join(dir, 'f.xlsx')
    fs.writeFileSync(xlsx, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
    execFileSync('soffice', ['--headless', '-env:UserInstallation=file://' + path.join(dir, 'profile'), '--convert-to', 'ods', '--outdir', dir, xlsx], { stdio: 'ignore', timeout: 120000 })
    assert.equal(rulesFromOdsBytes(fs.readFileSync(path.join(dir, 'f.ods')), fflate, ['Costs'])[0].filter, 'A1:B3')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
