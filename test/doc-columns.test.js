// Columns in documents (proposals/2026-12-08-document-columns.md): the
// schema's rules, every export, .docx and .odt both ways and version
// history. happy-dom stands in for the page. Asserts compare plain values.

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fflate = require('fflate')
const JSZip = require('jszip')
const { Window } = require('happy-dom')
const docModel = require('../src/doc/docModel')

globalThis.window = new Window()
globalThis.document = window.document
window.pearoffice = { call: async () => ({}), on: () => () => {} }
const ui = (f) => path.join(__dirname, '..', 'src', 'ui', 'doc', f)
const load = async () => ({
  ...(await import(ui('docFiles.js'))),
  ...(await import(ui('odt.js'))),
  ...(await import(ui('versionDiff.js'))),
  ...(await import(ui('extensions.js'))),
  ...(await import('@tiptap/core'))
})

const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const cols = (count, line, ...content) => ({ type: 'columns', attrs: { count, line }, content })
const doc = (...content) => ({ type: 'doc', content })
const types = (json) => json.content.map((n) => n.type + (n.type === 'columns' ? '(' + n.attrs.count + (n.attrs.line ? ',line' : '') + ':' + types(n).join(' ') + ')' : n.content ? ':' + n.content.map((c) => c.text || '').join('') : ''))
const zipText = (bytes, name) => fflate.strFromU8(fflate.unzipSync(bytes)[name])

test('columns sit at the top level only and hold no page break', async () => {
  const f = await load()
  const schema = f.getSchema(f.documentExtensions())
  const ok = (json) => { try { schema.nodeFromJSON(json).check(); return true } catch { return false } }
  assert.equal(ok(doc(p('a'), cols(2, false, p('b'), p('c')))), true)
  assert.equal(ok(doc(cols(3, true, { type: 'bulletList', content: [{ type: 'listItem', content: [p('x')] }] }, { type: 'blockquote', content: [p('q')] }))), true)
  assert.equal(ok(doc(cols(2, false, cols(2, false, p('nested'))))), false)
  assert.equal(ok(doc(cols(2, false, p('a'), { type: 'pageBreak' }))), false)
  assert.equal(ok(doc({ type: 'blockquote', content: [cols(2, false, p('a'))] })), false)
  assert.equal(f.okColumnCount(3), 3)
  assert.equal(f.okColumnCount(7), 2)
  assert.equal(docModel.COLUMNS_VERSION, 8)
  assert.equal(docModel.VERSION >= 8, true) // fonts took 9
})

test('columns go out to PDF, .docx, .odt, Markdown and text', async () => {
  const f = await load()
  const json = doc(p('Intro'), cols(2, true, p('Left'), p('Right')), p('Outro'))
  const html = f.toHtml(json, 'T')
  assert.match(html, /<div [^>]*data-columns="2"[^>]*data-column-line[^>]*style="column-count: ?2; ?column-gap: ?12.7mm; ?column-fill: ?balance; ?column-rule: ?1px solid #9aa39a;?"/)

  const xml = zipText(await f.toDocx(json, 'T'), 'word/document.xml')
  // Three sections: before, the columns (continuous, two with a line), after.
  assert.equal((xml.match(/<w:sectPr\b/g) || []).length, 3)
  assert.match(xml, /<w:cols w:space="720" w:num="2" w:sep="(1|true)" w:equalWidth="(1|true)"\/>/)
  assert.equal((xml.match(/<w:type w:val="continuous"\/>/g) || []).length, 2)
  assert.equal(xml.indexOf('Left') < xml.indexOf('w:num="2"'), true) // the columns' section ends after its text

  const content = zipText(f.toOdt(json, 'T'), 'content.xml')
  assert.match(content, /<style:columns fo:column-count="2" fo:column-gap="1.27cm"><style:column-sep /)
  assert.match(content, /<text:section text:style-name="Sect\d+" text:name="Columns1"><text:p[^>]*>Left<\/text:p><text:p[^>]*>Right<\/text:p><\/text:section>/)

  assert.equal(f.toMarkdown(json), 'Intro\n\nLeft\n\nRight\n\nOutro\n')
  assert.equal(f.toText(json), 'Intro\n\nLeft\n\nRight\n\nOutro\n')
})

test('.docx and .odt columns come back as columns', async () => {
  const f = await load()
  const json = doc(p('Intro'), cols(3, true, p('A'), p('B')), p('Middle'), cols(2, false, p('C')), p('Outro'))
  const want = ['paragraph:Intro', 'columns(3,line:paragraph:A paragraph:B)', 'paragraph:Middle', 'columns(2:paragraph:C)', 'paragraph:Outro']
  const docx = await f.fileToJson('a.docx', await f.toDocx(json))
  assert.deepEqual(types(docx.json), want)
  const odt = await f.fileToJson('a.odt', f.toOdt(json))
  assert.deepEqual(types(odt.json), want)
})

// A .docx as Word writes one: the section break paragraph carries the
// columns section's settings, the last section's are at the end of the body.
async function wordFile (body) {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '</w:body></w:document>')
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))
}

test('Word\'s own columns: four come in as three, a whole document in columns', async () => {
  const f = await load()
  const sect = (cols) => '<w:sectPr><w:type w:val="continuous"/>' + cols + '<w:pgSz w:w="12240" w:h="15840"/></w:sectPr>'
  const one = await wordFile(
    '<w:p><w:r><w:t>Title</w:t></w:r></w:p>' +
    '<w:p><w:pPr>' + sect('<w:cols w:space="720"/>') + '</w:pPr></w:p>' +
    '<w:p><w:r><w:t>Col text</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>More</w:t></w:r></w:p>' +
    '<w:p><w:pPr>' + sect('<w:cols w:num="4" w:space="360" w:equalWidth="0"><w:col w:w="2000"/></w:cols>') + '</w:pPr></w:p>' +
    '<w:p><w:r><w:t>After</w:t></w:r></w:p>' + sect('<w:cols w:space="720"/>'))
  assert.deepEqual(types((await f.fileToJson('word.docx', one)).json), ['paragraph:Title', 'columns(3:paragraph:Col text paragraph:More)', 'paragraph:After'])
  const all = await wordFile('<w:p><w:r><w:t>Everything</w:t></w:r></w:p><w:p><w:r><w:t>here</w:t></w:r></w:p>' + sect('<w:cols w:num="2" w:sep="1" w:space="720"/>'))
  assert.deepEqual(types((await f.fileToJson('word.docx', all)).json), ['columns(2,line:paragraph:Everything paragraph:here)'])
})

test('version history shows text moved into columns', async () => {
  const f = await load()
  const rows = f.diffVersions(doc(p('One'), p('Two')), doc(p('One'), cols(2, false, p('Two'))))
  assert.deepEqual(rows.map((r) => r.op + ':' + r.parts.map((x) => x.text).join('')), ['same:One', 'add:Two columns', 'same:Two', 'add:End of columns'])
})
