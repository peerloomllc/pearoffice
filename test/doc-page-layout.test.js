// Page breaks, page size and where pages end
// (proposals/2026-12-04-document-page-layout.md). happy-dom stands in for the
// page. Asserts compare plain values only.

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fflate = require('fflate')
const JSZip = require('jszip')
const { Window } = require('happy-dom')

globalThis.window = new Window()
globalThis.document = window.document
window.pearoffice = { call: async () => ({}), on: () => () => {} }
const ui = (f) => path.join(__dirname, '..', 'src', 'ui', 'doc', f)
const load = async () => ({
  ...(await import(ui('docFiles.js'))),
  ...(await import(ui('odt.js'))),
  ...(await import(ui('pageLayout.js'))),
  ...(await import(ui('versionDiff.js')))
})

const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const BREAK = { type: 'pageBreak' }
const doc = (...content) => ({ type: 'doc', content })
const types = (json) => json.content.map((n) => n.type + (n.content ? ':' + n.content.map((c) => c.text || '').join('') : ''))
const zipText = (bytes, name) => fflate.strFromU8(fflate.unzipSync(bytes)[name])

test('the default page size is Letter in the US and A4 elsewhere', async () => {
  const f = await load()
  assert.equal(f.defaultPageSize('en-US'), 'letter')
  assert.equal(f.defaultPageSize('es-US'), 'letter')
  assert.equal(f.defaultPageSize('en-GB'), 'a4')
  assert.equal(f.defaultPageSize('de'), 'a4')
  assert.equal(f.defaultPageSize('en'), 'letter') // English alone means the US
  assert.equal(f.okPageSize('letter'), 'letter')
  assert.equal(f.okPageSize('legal'), null)
})

test('page breaks go out to PDF, .docx, .odt, Markdown and text', async () => {
  const f = await load()
  const json = doc(p('One'), BREAK, p('Two'), BREAK, { type: 'bulletList', content: [{ type: 'listItem', content: [p('Three')] }] })
  const html = f.toHtml(json, 'T', new Map(), { pageSize: 'letter' })
  assert.equal((html.match(/data-page-break/g) || []).length, 3) // two breaks and the CSS rule
  assert.match(html, /<div [^>]*style="break-before: ?page/)
  assert.equal(html.includes('@page{size:letter;margin:20mm}'), true)
  assert.equal(f.toHtml(json).includes('@page{size:A4;margin:20mm}'), true)

  const docx = await f.toDocx(json, 'T', new Map(), { pageSize: 'letter' })
  const xml = zipText(docx, 'word/document.xml')
  assert.equal((xml.match(/<w:br w:type="page"\/>/g) || []).length, 2)
  // The first break opens the paragraph it comes before.
  assert.match(xml, /<w:p>(<w:pPr>.*?<\/w:pPr>)?<w:r><w:br w:type="page"\/><\/w:r><w:r>(<w:rPr>.*?<\/w:rPr>)?<w:t xml:space="preserve">Two<\/w:t>/)
  assert.match(xml, /<w:pgSz w:w="12240" w:h="15840"/)
  assert.match(zipText(await f.toDocx(json), 'word/document.xml'), /<w:pgSz w:w="11906" w:h="16838"/)

  const odt = f.toOdt(json, 'T', new Map(), { pageSize: 'letter' })
  const content = zipText(odt, 'content.xml')
  const style = /style:name="(P\d+)"[^>]*><style:paragraph-properties fo:break-before="page"/.exec(content)[1]
  assert.equal(content.split('text:style-name="' + style + '"').length - 1, 2)
  assert.match(zipText(odt, 'styles.xml'), /fo:page-width="21.59cm" fo:page-height="27.94cm"/)
  assert.match(zipText(f.toOdt(json), 'styles.xml'), /fo:page-width="21cm" fo:page-height="29.7cm"/)

  assert.equal(f.toMarkdown(json), 'One\n\nTwo\n\n- Three\n')
  assert.equal(f.toText(json), 'One\n\nTwo\n\n- Three\n')
})

test('.docx and .odt page breaks come back as page breaks', async () => {
  const f = await load()
  const json = doc(p('One'), BREAK, p('Two'), { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Three' }] }, BREAK, { type: 'horizontalRule' }, p('Four'))
  const docx = await f.fileToJson('a.docx', await f.toDocx(json))
  // The line goes out as an empty paragraph with a border, which comes back as nothing.
  assert.deepEqual(types(docx.json), ['paragraph:One', 'pageBreak', 'paragraph:Two', 'heading:Three', 'pageBreak', 'paragraph:Four'])
  const odt = await f.fileToJson('a.odt', f.toOdt(json))
  assert.deepEqual(types(odt.json), ['paragraph:One', 'pageBreak', 'paragraph:Two', 'heading:Three', 'pageBreak', 'paragraph', 'paragraph:Four'])
})

// A .docx as Word writes one: a break inside a paragraph's text, a
// paragraph with pageBreakBefore and one with it turned off.
async function wordFile (body) {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '</w:body></w:document>')
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))
}

test('Word\'s own page breaks: in a paragraph and pageBreakBefore', async () => {
  const f = await load()
  const bytes = await wordFile(
    '<w:p><w:r><w:t>Before</w:t></w:r><w:r><w:br w:type="page"/></w:r><w:r><w:t>After</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>New page</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:pageBreakBefore w:val="0"/></w:pPr><w:r><w:t>Same page</w:t></w:r></w:p>' +
    '<w:p><w:r><w:br/><w:t>Line</w:t></w:r></w:p>' +
    '<w:p><w:r><w:br w:type="page"/></w:r></w:p><w:p><w:r><w:t>End</w:t></w:r></w:p>')
  const { json } = await f.fileToJson('word.docx', bytes)
  assert.deepEqual(types(json), ['paragraph:Before', 'pageBreak', 'paragraph:After', 'pageBreak', 'paragraph:New page', 'paragraph:Same page', 'paragraph:Line', 'pageBreak', 'paragraph:End'])
})

test('LibreOffice page breaks before and after, and soft page breaks ignored', async () => {
  const f = await load()
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"'
  const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '><office:automatic-styles>' +
    '<style:style style:name="P1" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-before="page"/></style:style>' +
    '<style:style style:name="P2" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-after="page"/></style:style>' +
    '</office:automatic-styles><office:body><office:text>' +
    '<text:p text:style-name="Standard">One</text:p><text:p text:style-name="P1">Two</text:p><text:p text:style-name="P2">Three</text:p>' +
    '<text:p text:style-name="Standard">Fo<text:soft-page-break/>ur</text:p></office:text></office:body></office:document-content>'
  const bytes = fflate.zipSync({ mimetype: fflate.strToU8('application/vnd.oasis.opendocument.text'), 'content.xml': fflate.strToU8(content) })
  const { json } = await f.fileToJson('libre.odt', bytes)
  assert.deepEqual(types(json), ['paragraph:One', 'pageBreak', 'paragraph:Two', 'paragraph:Three', 'pageBreak', 'paragraph:Four'])
})

test('version history shows a page break added', async () => {
  const f = await load()
  const rows = f.diffVersions(doc(p('One'), p('Two')), doc(p('One'), BREAK, p('Two')))
  assert.deepEqual(rows.map((r) => r.kind + ':' + r.op), ['p:same', 'pb:add', 'p:same'])
})

// Blocks for paginate on a 100 pixel page: { top, bottom } and lines.
const lines = (top, n, h = 10) => Array.from({ length: n }, (_, i) => ({ top: top + i * h, bottom: top + (i + 1) * h }))

test('where pages end: a picture that does not fit moves, with the heading before it', async () => {
  const f = await load()
  const blocks = [
    { top: 0, bottom: 40, text: true, pieces: lines(0, 4) },
    { top: 45, bottom: 55, heading: true, text: true, pieces: lines(45, 1) },
    { top: 60, bottom: 130, pieces: [] }, // a picture: no room, moves with the heading
    { top: 135, bottom: 145, text: true, pieces: lines(135, 1) }
  ]
  assert.deepEqual(f.paginate(blocks, 100), [{ index: 1, page: 2 }])
})

test('where pages end: manual breaks, a long paragraph split with orphans and widows, a tall table', async () => {
  const f = await load()
  // A manual break, then a paragraph of 25 lines from 0 on its page.
  assert.deepEqual(f.paginate([
    { top: 0, bottom: 10, text: true, pieces: lines(0, 1) },
    { top: 10, bottom: 10, forced: true },
    { top: 18, bottom: 268, text: true, pieces: lines(18, 25) }
  ], 100), [{ index: 2, page: 2 }, { index: 2, page: 3 }, { index: 2, page: 4 }])
  // A paragraph whose last line alone would go over: two lines go (widows).
  assert.deepEqual(f.paginate([
    { top: 0, bottom: 30, text: true, pieces: lines(0, 3) },
    { top: 35, bottom: 105, text: true, pieces: lines(35, 7) }
  ], 100), [{ index: 1, page: 2 }])
  // A table breaks between rows.
  assert.deepEqual(f.paginate([
    { top: 0, bottom: 50, text: true, pieces: lines(0, 5) },
    { top: 55, bottom: 175, pieces: lines(55, 4, 30) }
  ], 100), [{ index: 1, page: 2 }])
  // A break at the very start makes no empty page.
  assert.deepEqual(f.paginate([{ top: 0, bottom: 0, forced: true }, { top: 0, bottom: 10, pieces: [] }], 100), [])
})
