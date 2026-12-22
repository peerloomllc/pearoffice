// Saving a document as EPUB (src/ui/doc/epub.js): the parts of the file, the
// text as well-formed XHTML, the contents list, pictures and fonts as files.
// EPUB_OUT=<path> also writes the file, to check with epubcheck.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const fflate = require('fflate')
const { Window } = require('happy-dom')

globalThis.window = new Window()
globalThis.document = window.document
window.pearoffice = { call: async () => ({}), on: () => () => {} }
const ui = (f) => import(path.join(__dirname, '..', 'src', 'ui', 'doc', f))

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const FONT = fs.readFileSync(path.join(__dirname, 'fixtures', 'Caladea-Regular.ttf'))
const id = '0123456789abcdef'
const text = (t, ...marks) => ({ type: 'text', text: t, ...(marks.length ? { marks } : {}) })
const p = (...content) => ({ type: 'paragraph', content })
const h = (level, t) => ({ type: 'heading', attrs: { level }, content: [text(t)] })
const picture = { type: 'image', attrs: { ref: 'r', hash: 'h', mime: 'image/png', w: 40, h: 20, alt: 'A "dot"' } }
const JSON_DOC = {
  type: 'doc',
  content: [
    h(1, 'One & <two>'), p(text('Plain '), text('big', { type: 'textStyle', attrs: { fontSize: '22pt', fontFamily: 'font:' + id } }), { type: 'hardBreak' }, text('bad\u0001char')),
    h(3, 'Deep'), h(2, 'Second'), h(1, 'Last'),
    p(text('web', { type: 'link', attrs: { href: 'https://example.com/?a=1&b=2' } }), text(' file', { type: 'link', attrs: { href: 'pearoffice://folder/abc123' } })),
    { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(text('done'))] }, { type: 'taskItem', attrs: { checked: false }, content: [p(text('open'))] }] },
    picture, picture, { type: 'pageBreak' },
    { type: 'columns', attrs: { count: 2, line: true }, content: [p(text('in columns'))] },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [p(text('Head'))] }, { type: 'tableCell', content: [p(text('Cell'))] }] }] },
    { type: 'blockquote', content: [p(text('quoted'))] }, { type: 'horizontalRule' }, { type: 'codeBlock', content: [text('a < b')] }
  ]
}

// Every tag closed in order, attributes quoted, no stray & or <.
function wellFormed (xml) {
  const open = []
  const rest = xml.replace(/<\?[^>]*\?>|<!DOCTYPE[^>]*>/g, '').replace(/<(\/?)([\w:-]+)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g, (_, end, name, attrs, alone) => {
    if (end) { if (open.pop() !== name) open.push('!') } else if (!alone) open.push(name)
    return attrs
  })
  return open.length === 0 && !/[<]|&(?!amp;|lt;|gt;|quot;)/.test(rest)
}

async function make () {
  const { toHtml } = await ui('docFiles.js')
  const { toEpub } = await ui('epub.js')
  const html = toHtml(JSON_DOC, 'My & book', new Map([['r', { bytes: new Uint8Array(PNG), mime: 'image/png' }]]))
  return toEpub(html, 'My & book', { lang: 'en-GB', fonts: [{ font: { familyId: id, weight: '400', italic: false }, data: FONT.toString('base64') }] })
}

test('an EPUB has its parts, well-formed text and a contents list', async () => {
  const bytes = await make()
  if (process.env.EPUB_OUT) fs.writeFileSync(process.env.EPUB_OUT, bytes)
  // Sniffing readers look for the type at a fixed place.
  assert.equal(Buffer.from(bytes).toString('latin1', 30, 58), 'mimetypeapplication/epub+zip')
  const files = fflate.unzipSync(bytes)
  assert.equal(Object.keys(files).sort().join(), 'META-INF/container.xml,OEBPS/content.opf,OEBPS/content.xhtml,OEBPS/fonts/1.ttf,OEBPS/images/1.png,OEBPS/nav.xhtml,OEBPS/style.css,mimetype')
  const read = (f) => fflate.strFromU8(files[f])
  for (const f of Object.keys(files)) if (/\.(xml|opf|xhtml)$/.test(f)) assert.equal(wellFormed(read(f)), true, f)
  const body = read('OEBPS/content.xhtml')
  assert.equal(body.includes('One &amp; &lt;two&gt;') && body.includes('badchar') && body.includes('font-size: 2rem'), true)
  assert.equal(body.includes('font-family: po-' + id), true)
  assert.equal(body.includes('href="https://example.com/?a=1&amp;b=2"') && !body.includes('pearoffice://') && body.includes('file'), true)
  assert.equal(body.includes('\u2611') && body.includes('\u2610') && !/<(input|label)/.test(body), true)
  assert.equal(body.split('src="images/1.png"').length, 3) // one file, used twice
  assert.equal(/data-columns="2"[^>]*style=/.test(body), false)
  const nav = read('OEBPS/nav.xhtml')
  const li = (n, t, kids = '') => '<li><a href="content.xhtml#h' + n + '">' + t + '</a>' + kids + '</li>'
  assert.equal(nav.includes('<ol>' + li(1, 'One &amp; &lt;two&gt;', '<ol>' + li(2, 'Deep') + li(3, 'Second') + '</ol>') + li(4, 'Last') + '</ol>'), true)
  assert.equal(read('OEBPS/style.css').includes('src:url(fonts/1.ttf)') && !/@page|\dpt|background:#/.test(read('OEBPS/style.css')), true)
  assert.equal(Buffer.from(files['OEBPS/fonts/1.ttf']).equals(FONT), true)
  assert.equal(read('OEBPS/content.opf').includes('<dc:title>My &amp; book</dc:title><dc:language>en-GB</dc:language>'), true)
})

test('an empty document with no headings still makes a readable EPUB', async () => {
  const { toHtml } = await ui('docFiles.js')
  const { toEpub } = await ui('epub.js')
  const files = fflate.unzipSync(toEpub(toHtml({ type: 'doc', content: [{ type: 'paragraph' }] }, ''), '', { lang: '"bad"' }))
  assert.equal(fflate.strFromU8(files['OEBPS/nav.xhtml']).includes('<a href="content.xhtml">Untitled document</a>'), true)
  assert.equal(fflate.strFromU8(files['OEBPS/content.opf']).includes('<dc:language>en</dc:language>'), true)
})
