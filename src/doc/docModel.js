// A document inside its Yjs doc (proposals/2026-10-06-documents.md, "Inside
// the Yjs doc"): `meta` (title, kind 'doc', schema version) and `body`, a
// Y.XmlFragment in the editor's schema. The editor (TipTap's Collaboration
// extension, field 'body') reads and writes `body` directly.
//
// Versions: 1 is the first schema; 2 adds pictures (image nodes,
// proposals/2026-10-06-document-images.md). A document becomes 2 when its
// first picture goes in, so documents without pictures still open in
// builds that know only 1. 3 adds @ chips (chip nodes,
// proposals/2026-10-26-document-chips.md), the same way, and 4 dropdowns
// (dropdown nodes and the `lists` map, proposals/2026-10-29-document-dropdowns.md),
// 5 picture groups (pictureGroup nodes, proposals/2026-12-01-picture-snapping.md),
// 6 page breaks (pageBreak nodes, proposals/2026-12-04-document-page-layout.md),
// 7 comments (the `comments` map and the comment mark,
// proposals/2026-12-04-document-comments.md), 8 columns (columns nodes,
// proposals/2026-12-08-document-columns.md), 9 a person's own fonts (the
// `fonts` map, proposals/2026-12-22-custom-fonts.md).
// VERSION is the newest this build knows.
//
// `meta.pageSize` is 'a4' or 'letter', the page PDF, printing and .docx and
// .odt exports use; unset means the device's default (Letter in the US).

const Y = require('yjs')
const comments = require('../shared/comments')

const VERSION = 9
const FIRST_VERSION = 1
const PICTURES_VERSION = 2
const CHIPS_VERSION = 3
const DROPDOWNS_VERSION = 4
const PICTURE_GROUPS_VERSION = 5
const PAGE_BREAKS_VERSION = 6
const COMMENTS_VERSION = 7
const COLUMNS_VERSION = 8
const FONTS_VERSION = 9
const COMMENTS = 'comments'
const COMMENT_MARK = 'comment' // stored as comment--<hash> when marks overlap
const MAX_THREADS = 1000
const PAGE_BREAK = 'pageBreak'
const COLUMNS = 'columns'
const FIELD = 'body'
const IMAGE = 'image'

function capture (doc, fn) {
  let update = null
  const onUpdate = (u, origin) => { if (origin === 'local') update = u }
  doc.on('update', onUpdate)
  try {
    doc.transact(fn, 'local')
  } finally {
    doc.off('update', onUpdate)
  }
  return update
}

function initDoc (doc, { title = 'Untitled document' } = {}) {
  return capture(doc, () => {
    const meta = doc.getMap('meta')
    meta.set('title', title)
    meta.set('kind', 'doc')
    meta.set('version', FIRST_VERSION)
  })
}

function body (doc) {
  return doc.getXmlFragment(FIELD)
}

function version (doc) {
  return doc.getMap('meta').get('version') || FIRST_VERSION
}

// Raise the schema version to at least `v`. Call inside a transaction.
function raiseVersion (doc, v) {
  const meta = doc.getMap('meta')
  if ((meta.get('version') || FIRST_VERSION) < v) meta.set('version', v)
}

// Every image node in the body, in document order.
function images (doc) {
  const out = []
  const walk = (node) => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue
      if (child.nodeName === IMAGE) out.push(child)
      else walk(child)
    }
  }
  walk(body(doc))
  return out
}

// Whether the body holds a node named `name` anywhere.
function hasNode (doc, name) {
  const walk = (node) => node.toArray().some((c) => c instanceof Y.XmlElement && (c.nodeName === name || walk(c)))
  return walk(body(doc))
}

// The body as plain text, one line per block (paragraph, heading, list item,
// table cell), for tests and the file list.
function plainText (doc) {
  const lines = []
  const walk = (node) => {
    if (node instanceof Y.XmlText) return node.toDelta().map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('')
    let text = ''
    let blocks = false
    for (const child of node.toArray()) {
      if (child instanceof Y.XmlText) text += walk(child)
      else { blocks = true; const t = walk(child); if (t !== null) lines.push(t) }
    }
    return blocks ? null : text
  }
  for (const child of body(doc).toArray()) {
    const t = walk(child)
    if (t !== null) lines.push(t)
  }
  return lines.join('\n')
}

// Comments (proposals/2026-12-04-document-comments.md) in the root map
// `comments`, the same shape as a sheet's without the cell
// (src/shared/comments.js). An imported comment has author null and `from`,
// the name in the file. The text a thread is about carries the `comment`
// mark with its id (`thread`), which only the editor sees; a thread whose
// text was all deleted stays. The first thread moves the document to
// version 7. `id` is a fresh id from the caller.
function addComment (doc, { id, parent = null, author, text, at }) {
  const map = doc.getMap(COMMENTS)
  if (parent) comments.rootOf(map, parent)
  else if (comments.threadCount(map) >= MAX_THREADS) throw new Error('This document has as many comments as it can hold (' + MAX_THREADS + ')')
  const value = comments.newComment({ parent, author, text, at })
  return capture(doc, () => {
    map.set(id, value)
    if (!parent) raiseVersion(doc, COMMENTS_VERSION)
  })
}

function editComment (doc, id, author, text, at) {
  const map = doc.getMap(COMMENTS)
  comments.ownIn(map, id, author)
  return capture(doc, () => comments.editIn(map, id, author, text, at))
}

// Returns { update, gone }: gone when the whole thread went.
function deleteComment (doc, id, author) {
  const map = doc.getMap(COMMENTS)
  comments.ownIn(map, id, author)
  let gone = false
  const update = capture(doc, () => { gone = comments.deleteIn(map, id, author) })
  return { update, gone }
}

function resolveComment (doc, id, resolved) {
  const map = doc.getMap(COMMENTS)
  const c = map.get(id)
  if (!c || typeof c !== 'object' || c.parent) throw new Error('No such thread')
  return capture(doc, () => comments.resolveIn(map, id, resolved))
}

// The threads, unsorted (the editor puts them in text order).
function getComments (doc) {
  return comments.threadsIn(doc.getMap(COMMENTS))
}

function hasComments (doc) {
  return comments.threadCount(doc.getMap(COMMENTS)) > 0
}

const isCommentKey = (k) => k === COMMENT_MARK || k.startsWith(COMMENT_MARK + '--')

// Every thread id the body's comment marks name.
function commentMarks (doc) {
  const out = new Set()
  eachText(body(doc), (t) => {
    for (const d of t.toDelta()) for (const [k, v] of Object.entries(d.attributes || {})) if (isCommentKey(k) && v && v.thread) out.add(v.thread)
  })
  return out
}

// No comments and no comment marks (a file made from a template). Call
// inside a transaction.
function dropComments (doc) {
  const map = doc.getMap(COMMENTS)
  for (const k of [...map.keys()]) map.delete(k)
  eachText(body(doc), (t) => {
    let at = 0
    for (const d of t.toDelta()) {
      const n = typeof d.insert === 'string' ? d.insert.length : 1
      const off = {}
      for (const k of Object.keys(d.attributes || {})) if (isCommentKey(k)) off[k] = null
      if (Object.keys(off).length) t.format(at, n, off)
      at += n
    }
  })
}

function eachText (node, fn) {
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText) fn(child)
    else if (child instanceof Y.XmlElement) eachText(child, fn)
  }
}

module.exports = { VERSION, FIRST_VERSION, PICTURES_VERSION, CHIPS_VERSION, DROPDOWNS_VERSION, PICTURE_GROUPS_VERSION, PAGE_BREAKS_VERSION, COMMENTS_VERSION, COLUMNS_VERSION, FONTS_VERSION, COLUMNS, COMMENTS, COMMENT_MARK, MAX_THREADS, PAGE_BREAK, FIELD, IMAGE, capture, initDoc, body, version, raiseVersion, images, hasNode, plainText, addComment, editComment, deleteComment, resolveComment, getComments, hasComments, commentMarks, dropComments, isCommentKey }
