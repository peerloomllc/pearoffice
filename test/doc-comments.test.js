// Comments in documents (proposals/2026-12-04-document-comments.md): the
// comments map, version 7, overlapping threads, templates, version history
// leaving comments out and .docx and .odt in and out. happy-dom stands in
// for the page. Asserts compare plain values only.

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const Y = require('yjs')
const b4a = require('b4a')
const fflate = require('fflate')
const JSZip = require('jszip')
const { Window } = require('happy-dom')
const docModel = require('../src/doc/docModel')
const model = require('../src/sheet/sheetModel')
const history = require('../src/doc/history')

globalThis.window = new Window()
globalThis.document = window.document
window.pearoffice = { call: async () => ({}), on: () => () => {} }
const ui = (f) => path.join(__dirname, '..', 'src', 'ui', 'doc', f)
const load = async () => ({ ...(await import(ui('docFiles.js'))), ...(await import(ui('odt.js'))) })

const ALEX = 'a'.repeat(64)
const SAM = 'b'.repeat(64)

function newDoc () {
  const doc = new Y.Doc()
  docModel.initDoc(doc, { title: 'T' })
  return doc
}

// The text each thread marks, from the editor's JSON: id -> text.
function marked (json) {
  const out = {}
  const walk = (n) => {
    for (const c of n.content || []) {
      if (c.type === 'text') for (const m of c.marks || []) if (m.type === 'comment') out[m.attrs.thread] = (out[m.attrs.thread] || '') + c.text
      walk(c)
    }
  }
  walk(json)
  return out
}

test('the comments map: text limits, own-only edits, threads at most 1000', () => {
  const doc = newDoc()
  assert.throws(() => docModel.addComment(doc, { id: 'x', author: ALEX, text: '   ', at: 1 }), /needs some text/)
  docModel.addComment(doc, { id: 't1', author: ALEX, text: 'x'.repeat(2500), at: 1 })
  assert.equal(docModel.getComments(doc)[0].text.length, 2000)
  assert.throws(() => docModel.editComment(doc, 't1', SAM, 'no', 2), /Only the person who wrote/)
  assert.throws(() => docModel.deleteComment(doc, 't1', SAM), /Only the person who wrote/)
  docModel.editComment(doc, 't1', ALEX, 'Shorter', 2)
  const t = docModel.getComments(doc)[0]
  assert.equal(t.text, 'Shorter')
  assert.equal(t.edited, 2)
  assert.throws(() => docModel.addComment(doc, { id: 'r', parent: 'nope', author: SAM, text: 'hi', at: 3 }), /No such comment/)
  docModel.addComment(doc, { id: 'r1', parent: 't1', author: SAM, text: 'Reply', at: 3 })
  // A reply to a reply is refused, as in sheets.
  assert.throws(() => docModel.addComment(doc, { id: 'r2', parent: 'r1', author: SAM, text: 'hi', at: 4 }), /No such comment/)
  assert.throws(() => docModel.resolveComment(doc, 'r1', true), /No such thread/)
  const many = newDoc()
  for (let i = 0; i < docModel.MAX_THREADS; i++) many.getMap('comments').set('k' + i, { parent: null, author: ALEX, text: 'x', at: i })
  assert.throws(() => docModel.addComment(many, { id: 'over', author: ALEX, text: 'one more', at: 1 }), /as many comments as it can hold/)
  // Replies still go on.
  docModel.addComment(many, { id: 'rr', parent: 'k1', author: ALEX, text: 'reply', at: 2 })
  doc.destroy()
  many.destroy()
})

test('the first thread moves the document to version 7; a reply alone does not need it', () => {
  const doc = newDoc()
  assert.equal(docModel.version(doc), 1)
  docModel.addComment(doc, { id: 't1', author: ALEX, text: 'First', at: 1 })
  assert.equal(docModel.version(doc), 7)
  assert.equal(docModel.VERSION >= 7, true) // columns took 8
  assert.equal(docModel.hasComments(doc), true)
  doc.destroy()
})

test('resolving beside an edit made at the same time keeps both', () => {
  const a = newDoc()
  docModel.addComment(a, { id: 't1', author: ALEX, text: 'First', at: 1 })
  const b = new Y.Doc()
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  const ua = docModel.editComment(a, 't1', ALEX, 'First, edited', 2)
  const ub = docModel.resolveComment(b, 't1', true)
  Y.applyUpdate(a, ub)
  Y.applyUpdate(b, ua)
  for (const d of [a, b]) {
    const t = docModel.getComments(d)[0]
    assert.equal(t.text, 'First, edited')
    assert.equal(t.resolved, true)
  }
  docModel.resolveComment(a, 't1', false)
  assert.equal(docModel.getComments(a)[0].resolved, false)
  a.destroy()
  b.destroy()
})

test('a deleted thread with replies stays as deleted; without replies it goes', () => {
  const doc = newDoc()
  docModel.addComment(doc, { id: 't1', author: ALEX, text: 'First', at: 1 })
  docModel.addComment(doc, { id: 'r1', parent: 't1', author: SAM, text: 'Reply', at: 2 })
  assert.equal(docModel.deleteComment(doc, 't1', ALEX).gone, false)
  let t = docModel.getComments(doc)
  assert.equal(t.length, 1)
  assert.equal(t[0].deleted, true)
  assert.equal(t[0].text, '')
  assert.deepEqual(t[0].replies.map((r) => r.text), ['Reply'])
  docModel.addComment(doc, { id: 't2', author: ALEX, text: 'Second', at: 3 })
  docModel.resolveComment(doc, 't2', true)
  assert.equal(docModel.deleteComment(doc, 't2', ALEX).gone, true)
  assert.equal(doc.getMap('comments').has('t2:resolved'), false)
  t = docModel.getComments(doc)
  assert.deepEqual(t.map((x) => x.id), ['t1'])
  doc.destroy()
})

test('two threads on the same words both keep their mark, through Yjs and back', async () => {
  const f = await load()
  const json = {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [
        { type: 'text', text: 'one ' },
        { type: 'text', text: 'two', marks: [{ type: 'comment', attrs: { thread: 'A' } }, { type: 'comment', attrs: { thread: 'B' } }] },
        { type: 'text', text: ' three', marks: [{ type: 'comment', attrs: { thread: 'B' } }] }
      ]
    }]
  }
  const doc = new Y.Doc()
  Y.applyUpdate(doc, f.jsonToUpdate(json, [{ id: 'A', parent: null, from: 'Alex', text: 'a', at: 1 }, { id: 'B', parent: null, from: 'Sam', text: 'b', at: 2 }]))
  const back = f.docToJson(doc)
  assert.deepEqual(marked(back), { A: 'two', B: 'two three' })
  assert.deepEqual([...docModel.commentMarks(doc)].sort(), ['A', 'B'])
  assert.deepEqual(docModel.getComments(doc).map((t) => [t.id, t.author, t.from]).sort(), [['A', null, 'Alex'], ['B', null, 'Sam']])
  // A file made from it as a template has no comments and no marks.
  doc.getMap('meta').set('kind', 'doc')
  const copy = new Y.Doc()
  Y.applyUpdate(copy, model.templateState(doc))
  assert.equal(copy.getMap('comments').size, 0)
  assert.deepEqual(marked(f.docToJson(copy)), {})
  assert.equal(docModel.plainText(copy), 'one two three')
  doc.destroy()
  copy.destroy()
})

test('restoring an old version keeps the marks of threads made after it', async () => {
  const { lostThreadRanges } = await import(ui('commentMarks.js'))
  const { documentExtensions } = await import(ui('extensions.js'))
  const { getSchema } = await import('@tiptap/core')
  const schema = getSchema(documentExtensions())
  const c = (thread) => [{ type: 'comment', attrs: { thread } }]
  // Now: "red" twice, the second one commented (A), "blue sky" over two
  // words (B), "gone" (C) and an old thread (D) the old version has too.
  const now = schema.nodeFromJSON({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'red and ' }, { type: 'text', text: 'red', marks: c('A') }, { type: 'text', text: ' again' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'blue sky', marks: c('B') }, { type: 'text', text: ' and ' }, { type: 'text', text: 'gone', marks: c('C') }, { type: 'text', text: ' old', marks: c('D') }] }
    ]
  })
  // The old version: same words, a word changed, no "gone", D still marked.
  const old = schema.nodeFromJSON({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'red but red again' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'blue sky and', marks: [] }, { type: 'text', text: ' old', marks: c('D') }] }
    ]
  })
  const got = lostThreadRanges(now, old, new Set(['A', 'B', 'C', 'D']))
  const words = got.map((r) => [r.thread, old.textBetween(r.from, r.to), r.from])
  // A goes on the nearer "red" (the second), B on "blue sky", C nowhere, D left alone.
  assert.deepEqual(words.map((w) => w.slice(0, 2)), [['A', 'red'], ['B', 'blue sky']])
  assert.equal(words[0][2] > 4, true)
  // A thread that was deleted is not marked again.
  assert.deepEqual(lostThreadRanges(now, old, new Set(['B'])).map((r) => r.thread), ['B'])
})

test('version history leaves out edits that only add, change or resolve comments', async () => {
  const f = await load()
  const doc = new Y.Doc()
  const edits = []
  let n = 0
  const record = (fn) => {
    const before = Y.encodeStateVector(doc)
    fn()
    edits.push({ key: 'y/w/' + String(n).padStart(12, '0'), data: b4a.toString(Y.encodeStateAsUpdate(doc, before), 'base64'), at: 1.8e12 + n * 1000, identity: 'w', start: null })
    n++
  }
  record(() => Y.applyUpdate(doc, f.jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello world' }] }] })))
  record(() => Y.applyUpdate(doc, docModel.addComment(doc, { id: 't1', author: ALEX, text: 'Note', at: 1 })))
  // The mark the editor adds: a format on the text.
  record(() => docModel.body(doc).get(0).get(0).format(0, 5, { 'comment--x': { thread: 't1' } }))
  record(() => Y.applyUpdate(doc, docModel.resolveComment(doc, 't1', true)))
  record(() => docModel.body(doc).get(0).get(0).insert(11, '!'))
  record(() => docModel.body(doc).get(0).get(0).format(0, 5, { bold: {} }))
  const kept = history.textEdits(edits).map((e) => Number(e.key.slice(-12)))
  assert.deepEqual(kept, [0, 4, 5])
  doc.destroy()
})

// A Word file with three comments: one on "quick brown" with a reply (from
// commentsExtended.xml), one resolved on "lazy dog" and one with no anchors.
function wordFile () {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"'
  const r = (t) => '<w:r><w:t xml:space="preserve">' + t + '</w:t></w:r>'
  const ref = (id) => '<w:r><w:commentReference w:id="' + id + '"/></w:r>'
  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + W + '><w:body>' +
    '<w:p>' + r('The ') + '<w:commentRangeStart w:id="0"/><w:commentRangeStart w:id="1"/>' + r('quick brown') + '<w:commentRangeEnd w:id="0"/><w:commentRangeEnd w:id="1"/>' + ref(0) + ref(1) + r(' fox.') + '</w:p>' +
    '<w:p>' + r('Jumps over the ') + '<w:commentRangeStart w:id="2"/>' + r('lazy dog') + '<w:commentRangeEnd w:id="2"/>' + ref(2) + '</w:p>' +
    '<w:sectPr/></w:body></w:document>'
  const c = (id, author, date, text, para) => '<w:comment w:id="' + id + '" w:author="' + author + '" w:date="' + date + '" w:initials="X"><w:p w14:paraId="' + para + '"><w:r><w:annotationRef/></w:r>' + r(text) + '</w:p></w:comment>'
  const comments = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments ' + W + '>' +
    c(0, 'Alex', '2026-11-01T10:00:00Z', 'Which fox?', '00000001') +
    c(1, 'Sam', '2026-11-02T10:00:00Z', 'The red one.', '00000002') +
    c(2, 'Alex', '2026-11-03T10:00:00Z', 'Fixed already', '00000003') +
    c(3, 'Kim', '2026-11-04T10:00:00Z', 'Lost anchor', '00000004') + '</w:comments>'
  const ext = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx ' + W + '>' +
    '<w15:commentEx w15:paraId="00000001" w15:done="0"/><w15:commentEx w15:paraId="00000002" w15:paraIdParent="00000001" w15:done="0"/><w15:commentEx w15:paraId="00000003" w15:done="1"/></w15:commentsEx>'
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>')
  zip.file('word/document.xml', document)
  zip.file('word/comments.xml', comments)
  zip.file('word/commentsExtended.xml', ext)
  return zip.generateAsync({ type: 'uint8array' })
}

// Threads as the importer gives them, by their first comment's text.
function threadsOf (comments) {
  const out = {}
  for (const c of comments.filter((x) => !x.parent)) out[c.text] = { id: c.id, from: c.from, resolved: c.resolved, replies: comments.filter((x) => x.parent === c.id).map((x) => x.from + ': ' + x.text) }
  return out
}

test('.docx import: comments with a reply, a resolved thread and one without anchors', async () => {
  const f = await load()
  const r = await f.fileToJson('Fox.docx', await wordFile())
  const t = threadsOf(r.comments)
  assert.deepEqual(Object.keys(t).sort(), ['Fixed already', 'Lost anchor', 'Which fox?'])
  assert.deepEqual(t['Which fox?'].replies, ['Sam: The red one.'])
  assert.equal(t['Which fox?'].from, 'Alex')
  assert.equal(t['Which fox?'].resolved, false)
  assert.equal(t['Fixed already'].resolved, true)
  const m = marked(r.json)
  assert.equal(m[t['Which fox?'].id], 'quick brown')
  assert.equal(m[t['Fixed already'].id], 'lazy dog')
  assert.equal(m[t['Lost anchor'].id], 'The') // the first word
  assert.equal(r.comments.find((c) => c.text === 'Which fox?').at, Date.parse('2026-11-01T10:00:00Z'))
  // No marker is left in the text.
  assert.equal(JSON.stringify(r.json).match(/[]/), null)
  assert.equal(JSON.stringify(r.json).includes('The quick brown fox.'), false) // split by the marks
})

test('.odt import: annotations, a reply and a point comment', async () => {
  const f = await load()
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"'
  const note = (name, by, text, extra = '') => '<office:annotation' + (name ? ' office:name="' + name + '"' : '') + extra + '><dc:creator>' + by + '</dc:creator><dc:date>2026-11-05T09:00:00</dc:date><text:p>' + text + '</text:p></office:annotation>'
  const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ' office:version="1.3"><office:body><office:text>' +
    '<text:p>Hello ' + note('n1', 'Alex', 'Greeting?') + 'big world' + '<office:annotation-end office:name="n1"/>' + note('n2', 'Sam', 'Yes', ' loext:parent-name="n1"') + ' today.</text:p>' +
    '<text:p>Second ' + note(null, 'Kim', 'Here') + 'line</text:p>' +
    '</office:text></office:body></office:document-content>'
  const bytes = fflate.zipSync({ mimetype: fflate.strToU8('application/vnd.oasis.opendocument.text'), 'content.xml': fflate.strToU8(content), 'styles.xml': fflate.strToU8('<?xml version="1.0"?><office:document-styles ' + NS + '/>') })
  const r = await f.fileToJson('Hello.odt', bytes)
  const t = threadsOf(r.comments)
  assert.deepEqual(Object.keys(t).sort(), ['Greeting?', 'Here'])
  assert.deepEqual(t['Greeting?'].replies, ['Sam: Yes'])
  const m = marked(r.json)
  assert.equal(m[t['Greeting?'].id], 'big world')
  assert.equal(m[t.Here.id], 'line')
})

// Threads as docModel.getComments gives them, for the exports.
const THREADS = [
  { id: 'A', author: ALEX, text: 'Which fox?', at: Date.parse('2026-11-01T10:00:00Z'), resolved: false, replies: [{ id: 'A1', author: SAM, text: 'The red one.', at: Date.parse('2026-11-02T10:00:00Z') }] },
  { id: 'B', author: null, from: 'Kim', text: 'Fixed already', at: Date.parse('2026-11-03T10:00:00Z'), resolved: true, replies: [] },
  { id: 'C', author: SAM, text: 'Text gone', at: 5, resolved: false, replies: [] }
]
const JSON_DOC = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'The ' }, { type: 'text', text: 'quick brown', marks: [{ type: 'comment', attrs: { thread: 'A' } }] }, { type: 'text', text: ' fox.' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Jumps over the ' }, { type: 'text', text: 'lazy dog', marks: [{ type: 'bold' }, { type: 'comment', attrs: { thread: 'B' } }] }] }
  ]
}
const names = (k) => ({ [ALEX]: 'Alex', [SAM]: 'Sam' }[k] || '')

test('.docx export writes real comments that come back in', async () => {
  const f = await load()
  const bytes = await f.toDocx(JSON_DOC, 'Fox', new Map(), { comments: THREADS, nameOf: names })
  const files = fflate.unzipSync(bytes)
  const comments = fflate.strFromU8(files['word/comments.xml'])
  assert.match(comments, /w:author="Alex"/)
  assert.match(comments, /w:author="Kim"/)
  assert.match(comments, /w:date="2026-11-01T10:00:00/)
  assert.match(fflate.strFromU8(files['word/commentsExtended.xml']), /w15:done="1"/)
  const r = await f.fileToJson('Fox.docx', bytes)
  const t = threadsOf(r.comments)
  assert.deepEqual(Object.keys(t).sort(), ['Fixed already', 'Text gone', 'Which fox?'])
  assert.deepEqual(t['Which fox?'].replies, ['Sam: The red one.'])
  assert.equal(t['Fixed already'].resolved, true)
  assert.equal(t['Fixed already'].from, 'Kim')
  const m = marked(r.json)
  assert.equal(m[t['Which fox?'].id], 'quick brown')
  assert.equal(m[t['Fixed already'].id], 'lazy dog')
  assert.equal(m[t['Text gone'].id], 'The')
  // Without replies the done state still goes out.
  const lone = await f.toDocx(JSON_DOC, 'Fox', new Map(), { comments: [THREADS[1]], nameOf: names })
  const back = await f.fileToJson('Lone.docx', lone)
  assert.deepEqual(back.comments.map((c) => [c.text, c.resolved]), [['Fixed already', true]])
  // Nothing about comments in a file without them.
  const none = fflate.unzipSync(await f.toDocx(JSON_DOC, 'Fox'))
  assert.equal('word/comments.xml' in none && fflate.strFromU8(none['word/comments.xml']).includes('w:comment '), false)
})

test('.odt export writes annotations that come back in; PDF and Markdown carry none', async () => {
  const f = await load()
  const bytes = f.toOdt(JSON_DOC, 'Fox', new Map(), { comments: THREADS, nameOf: names })
  const content = fflate.strFromU8(fflate.unzipSync(bytes)['content.xml'])
  assert.match(content, /<dc:creator>Alex<\/dc:creator>/)
  assert.match(content, /office:annotation-end office:name="__Annotation__1"/)
  const r = await f.fileToJson('Fox.odt', bytes)
  const t = threadsOf(r.comments)
  assert.deepEqual(Object.keys(t).sort(), ['Fixed already', 'Text gone', 'Which fox?'])
  assert.deepEqual(t['Which fox?'].replies, ['Sam: The red one.'])
  assert.equal(marked(r.json)[t['Which fox?'].id], 'quick brown')
  assert.equal(f.toHtml(JSON_DOC, 'Fox').includes('data-comment'), false)
  assert.equal(f.toMarkdown(JSON_DOC).includes('Which fox'), false)
})
