// Comment threads in a Y.Map, for sheets (comments:<tabId>,
// proposals/2026-10-04-sheet-tools.md) and documents (comments,
// proposals/2026-12-04-document-comments.md). id -> { parent, author, text,
// at, edited, deleted, ...where }, and "<id>:resolved" -> true for a resolved
// thread (a key of its own, so resolving never overwrites an edit made at the
// same time). A thread is a comment with no parent and its replies. Authors
// may change or delete only their own. Call these inside a transaction.

// No ids here: the UI reads threads with this too, and ids need sodium.

const { shownText } = require('./text')

const COMMENT_MAX = 2000

function commentText (text) {
  const t = String(text || '').trim()
  if (!t) throw new Error('A comment needs some text')
  return t.slice(0, COMMENT_MAX)
}

// The thread a reply goes on, checked.
function rootOf (map, parent) {
  const root = map.get(parent)
  if (!root || typeof root !== 'object' || root.parent) throw new Error('No such comment')
  return root
}

function threadCount (map) {
  let n = 0
  for (const [id, c] of map.entries()) if (!id.includes(':') && c && typeof c === 'object' && !c.parent) n++
  return n
}

// A new comment's value, without writing it: `where` holds what places it
// (a sheet's row and column ids).
function newComment ({ parent = null, author, text, at, where = {} }) {
  return { ...where, parent: parent || null, author: author === null ? null : String(author), text: commentText(text), at: Number(at) || 0 }
}

function ownIn (map, id, author) {
  const c = map.get(id)
  if (!c || typeof c !== 'object' || c.deleted) throw new Error('No such comment')
  if (c.author !== author) throw new Error('Only the person who wrote a comment can change it')
  return c
}

function editIn (map, id, author, text, at) {
  const c = ownIn(map, id, author)
  map.set(id, { ...c, text: commentText(text), edited: Number(at) || 0 })
}

// A thread that still has replies keeps its first comment as "deleted".
// Returns true when the whole thread went.
function deleteIn (map, id, author) {
  const c = ownIn(map, id, author)
  const replies = !c.parent && [...map.values()].some((x) => x && x.parent === id && !x.deleted)
  if (replies) { map.set(id, { ...c, text: '', deleted: true }); return false }
  map.delete(id)
  if (map.has(id + ':resolved')) map.delete(id + ':resolved')
  return !c.parent
}

function resolveIn (map, id, resolved) {
  const c = map.get(id)
  if (!c || typeof c !== 'object' || c.parent) throw new Error('No such thread')
  if (resolved) map.set(id + ':resolved', true)
  else if (map.has(id + ':resolved')) map.delete(id + ':resolved')
}

// The threads: [{ id, author, from, text, at, edited, deleted, resolved,
// replies: [...], ...placed(c) }], oldest reply first, unsorted. `placed`
// gives a thread's place fields, or null to leave it out. A thread whose
// comments are all deleted is left out.
function threadsIn (map, placed = () => ({})) {
  const roots = new Map()
  const replies = []
  for (const [id, c] of map.entries()) {
    if (id.includes(':') || !c || typeof c !== 'object') continue
    if (c.parent) { replies.push({ id, ...c }); continue }
    const place = placed(c)
    if (!place) continue
    roots.set(id, { id, ...place, author: c.author, ...(c.from ? { from: shownText(c.from) } : {}), text: shownText(c.text, COMMENT_MAX), at: c.at, edited: c.edited || null, deleted: !!c.deleted, resolved: map.get(id + ':resolved') === true, replies: [] })
  }
  for (const r of replies) {
    const root = roots.get(r.parent)
    if (root && !r.deleted) root.replies.push({ id: r.id, author: r.author, ...(r.from ? { from: shownText(r.from) } : {}), text: shownText(r.text, COMMENT_MAX), at: r.at, edited: r.edited || null })
  }
  return [...roots.values()]
    .filter((x) => !x.deleted || x.replies.length)
    .map((x) => ({ ...x, replies: x.replies.sort(byTime) }))
}

const byTime = (a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)

module.exports = { COMMENT_MAX, commentText, rootOf, threadCount, newComment, ownIn, editIn, deleteIn, resolveIn, threadsIn, byTime }
