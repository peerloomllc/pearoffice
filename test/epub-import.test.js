// Opening an EPUB as a document (src/ui/doc/epubImport.js): a small book made
// here with what real ones have (chapters, style sheets, a cover in an SVG,
// links between chapters, self-closed anchors), PearOffice's own e-books back
// again, and a protected one refused.

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fflate = require('fflate')
const { Window } = require('happy-dom')

globalThis.window = new Window()
globalThis.document = window.document
window.pearoffice = { call: async () => ({}), on: () => () => {} }
const ui = (f) => import(path.join(__dirname, '..', 'src', 'ui', 'doc', f))
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

const page = (body) => '<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title/><link rel="stylesheet" type="text/css" href="../css/book.css"/></head><body class="calibre">' + body + '</body></html>'
function book (chapters, extra = {}) {
  const u8 = fflate.strToU8
  const files = {
    mimetype: u8('application/epub+zip'),
    'META-INF/container.xml': u8('<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OPS/css/book.css': u8('/* x */ @font-face{font-family:F;src:url(f.ttf)} @media print { .i { font-weight: bold } } .i, .it { font-style: italic } .b { font-weight: bold; color: red } .mid { text-align: center } .up { vertical-align: super }'),
    'OPS/pics/my cover.png': new Uint8Array(PNG)
  }
  chapters.forEach((c, i) => { files['OPS/text/c' + i + '.xhtml'] = u8(page(c)) })
  files['OPS/book.opf'] = u8('<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><opf:metadata><dc:title>A &amp; B</dc:title></opf:metadata><opf:manifest><opf:item id="nav" href="nav.xhtml" properties="nav"/>' +
    chapters.map((_, i) => '<opf:item id="c' + i + '" href="text/c' + i + '.xhtml" media-type="application/xhtml+xml"/>').reverse().join('') + '</opf:manifest><opf:spine><opf:itemref idref="nav"/>' + chapters.map((_, i) => '<opf:itemref idref="c' + i + '"/>').join('') + '</opf:spine></opf:package>')
  files['OPS/nav.xhtml'] = u8(page('<nav>CONTENTS LIST</nav>'))
  for (const [k, v] of Object.entries(extra)) files[k] = u8(v)
  return fflate.zipSync(files)
}
// The JSON as lines: 'type:text', with *italic*, _bold_ and ^raised^ text.
function outline (json) {
  const lines = []
  const walk = (n) => {
    if (n.type === 'image') { lines.push('image:' + n.attrs.ref); return }
    if (!(n.content || []).some((c) => c.type === 'text')) { if (!n.content) lines.push(n.type); else n.content.forEach(walk); return }
    lines.push(n.type + (n.attrs.level || '') + (n.attrs.textAlign === 'center' ? '|' : '') + ':' + n.content.map((c) => (c.marks || []).reduce((t, m) => { const s = { italic: '*', bold: '_', superscript: '^', link: '~' }[m.type] || ''; return s + t + s }, c.text || '')).join(''))
  }
  json.content.forEach(walk)
  return lines
}

test('a book comes in as chapters in reading order, with its looks and pictures', async () => {
  const f = await ui('docFiles.js')
  const bytes = book([
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image width="1" height="1" xlink:href="../pics/my%20cover.png"/></svg>',
    '<section><h1 class="chapter-title" id="footnote-9"><a id="p1"/>One</h1><p class="i">All slanted</p><p>Some <span class="it">slanted</span>, <span class="b">strong</span> and noted<a class="up" href="c2.xhtml#n1">1</a>. <a href="https://example.com/">Web</a></p><div class="mid"><p>***</p></div><p><img src="../pics/my cover.png" alt="Again"/></p></section>',
    '<h2><a id="x"/><img src="../pics/my cover.png" alt=""/><br/><br/>Two</h2><ul><li>First</li><li>Second</li></ul><img src="https://example.com/x.png"/>',
    '<p><br/></p><p>\u00a0</p><p><br/> Goes<br/>on.</p>'
  ])
  const r = await f.fileToJson('ugly_name.epub', bytes)
  assert.equal(r.title, 'A & B')
  assert.equal(r.pictures.length, 1) // used twice, kept once
  assert.equal(r.dropped, true) // the picture at a web address
  assert.deepEqual(outline(r.json), [
    'image:pending:0', 'pageBreak', 'heading1:One', 'paragraph:*All slanted*', 'paragraph:Some *slanted*, _strong_ and noted^1^. ~Web~', 'paragraph|:***', 'image:pending:0',
    'pageBreak', 'image:pending:0', 'heading2:Two', 'paragraph:First', 'paragraph:Second', 'paragraph:Goeson.'
  ])
})

test("PearOffice's own e-book comes back the same", async () => {
  const f = await ui('docFiles.js')
  const { toEpub } = await ui('epub.js')
  const md = '# Plan\n\nSome **bold** and [web](https://example.com/).\n\n- [x] Dig\n- [ ] Plant\n\n## Beds\n\n1. One\n2. Two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n> Said\n\n![Dot](data:image/png;base64,' + PNG.toString('base64') + ')\n'
  const { json } = await f.fileToJson('a.md', new TextEncoder().encode(md))
  const image = json.content.find((n) => n.type === 'image')
  Object.assign(image.attrs, { mime: 'image/png', w: 1, h: 1 })
  json.content[1].content.push({ type: 'text', text: 'big', marks: [{ type: 'textStyle', attrs: { fontSize: '24pt', fontFamily: 'font:0123456789abcdef' } }] })
  const back = await f.fileToJson('a.epub', toEpub(f.toHtml(json, 'Plan', new Map([[image.attrs.ref, { bytes: new Uint8Array(PNG), mime: 'image/png' }]])), 'Plan'))
  assert.equal(f.toMarkdown(back.json).replace(/!\[.*/, ''), f.toMarkdown(json).replace(/!\[.*/, ''))
  const big = JSON.stringify(back.json).match(/"fontSize":"[^"]*"/g)
  assert.equal(big.join(), '"fontSize":"24pt"')
  assert.equal(JSON.stringify(back.json).includes('font:0123'), false)
  assert.equal(back.dropped, false)
  assert.equal(back.title, 'Plan')
})

test('a protected e-book and files that are not one are refused', async () => {
  const f = await ui('docFiles.js')
  const lock = (algorithm) => ({ 'META-INF/encryption.xml': '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="' + algorithm + '"/></enc:EncryptedData></encryption>' })
  await assert.rejects(f.fileToJson('a.epub', book(['<p>x</p>'], lock('http://www.w3.org/2001/04/xmlenc#aes128-cbc'))), /copy-protected/)
  assert.equal(outline((await f.fileToJson('a.epub', book(['<p>x</p>'], lock('http://www.idpf.org/2008/embedding')))).json).join(), 'paragraph:x')
  await assert.rejects(f.fileToJson('a.epub', new TextEncoder().encode('nope')), /not an e-book/)
  await assert.rejects(f.fileToJson('a.epub', fflate.zipSync({ 'a.txt': fflate.strToU8('x') })), /not an e-book/)
})
