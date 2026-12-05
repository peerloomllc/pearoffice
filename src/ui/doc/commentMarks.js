// Comments in documents (proposals/2026-12-04-document-comments.md): the
// `comment` mark on the text a thread is about, and the highlight. The mark
// has one attribute, `thread` (the thread's first comment id). Marks of this
// type may overlap, so two threads can cover the same words; text typed
// inside a commented range joins it and text typed at its edges does not.
// The threads themselves are in the document's `comments` map (docModel.js).
//
// The highlight is a decoration: open threads are yellow, the selected one
// stronger, and the text of a comment being written is marked too. A paste
// keeps only marks of threads in this document.

import { Mark } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { Fragment, Slice } from '@tiptap/pm/model'

export const COMMENTS_VERSION = 7 // docModel.COMMENTS_VERSION
export const commentKey = new PluginKey('comments')

const EMPTY = { open: new Set(), all: new Set(), selected: null, draft: null }

// Each thread's ranges in the document: id -> [{ from, to }], in text order.
export function threadRanges (doc) {
  const out = new Map()
  doc.descendants((node, pos) => {
    if (!node.isInline) return true
    for (const m of node.marks) {
      if (m.type.name !== 'comment' || !m.attrs.thread) continue
      const list = out.get(m.attrs.thread) || []
      const last = list[list.length - 1]
      if (last && last.to === pos) last.to = pos + node.nodeSize
      else list.push({ from: pos, to: pos + node.nodeSize })
      out.set(m.attrs.thread, list)
    }
    return false
  })
  return out
}

// The threads in the order their text comes in the document; those whose
// text was all deleted come last, oldest first, with `gone`.
export function inTextOrder (threads, doc) {
  const ranges = threadRanges(doc)
  const at = (t) => (ranges.get(t.id) || [])[0]
  const placed = threads.filter(at).sort((a, b) => at(a).from - at(b).from || at(b).to - at(a).to || (a.at - b.at))
  const gone = threads.filter((t) => !at(t)).sort((a, b) => a.at - b.at).map((t) => ({ ...t, gone: true }))
  return [...placed, ...gone]
}

// The open threads at a document position (a click), innermost first.
export function threadsAt (state, pos) {
  const { open } = commentKey.getState(state) || EMPTY
  const $pos = state.doc.resolve(pos)
  const found = new Map()
  for (const node of [$pos.nodeAfter, $pos.nodeBefore]) {
    if (!node) continue
    for (const m of node.marks) if (m.type.name === 'comment' && open.has(m.attrs.thread)) found.set(m.attrs.thread, true)
  }
  if (!found.size) return []
  const ranges = threadRanges(state.doc)
  const size = (id) => (ranges.get(id) || []).reduce((n, r) => n + r.to - r.from, 0)
  return [...found.keys()].sort((a, b) => size(a) - size(b))
}

function build (doc, s) {
  const out = []
  for (const [id, list] of threadRanges(doc)) {
    if (!s.open.has(id)) continue
    const cls = 'doc-comment' + (id === s.selected ? ' on' : '')
    for (const r of list) out.push(Decoration.inline(r.from, r.to, { class: cls, 'data-thread': id }))
  }
  if (s.draft && s.draft.to > s.draft.from) out.push(Decoration.inline(s.draft.from, s.draft.to, { class: 'doc-comment on draft' }))
  return DecorationSet.create(doc, out)
}

// Only marks of threads this document has.
function keepKnown (fragment, all) {
  const nodes = []
  fragment.forEach((n) => {
    const marks = n.marks.filter((m) => m.type.name !== 'comment' || all.has(m.attrs.thread))
    if (n.isText) nodes.push(n.mark(marks))
    else nodes.push(n.copy(keepKnown(n.content, all)).mark(marks))
  })
  return Fragment.fromArray(nodes)
}

export const CommentMark = Mark.create({
  name: 'comment',
  excludes: '',
  inclusive: false,
  priority: 90, // inside the other marks, so its spans stay short

  addOptions () {
    return { onOpen: null, onComment: null }
  },

  addAttributes () {
    return {
      thread: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-comment') || null,
        renderHTML: (a) => (a.thread ? { 'data-comment': a.thread } : {})
      }
    }
  },

  parseHTML () {
    return [{ tag: 'span[data-comment]' }]
  },

  renderHTML ({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0]
  },

  // Ctrl+Alt+M (Cmd+Option+M), Word's key.
  addKeyboardShortcuts () {
    return { 'Mod-Alt-m': () => (this.options.onComment ? this.options.onComment() !== false : false) }
  },

  addProseMirrorPlugins () {
    const options = this.options
    return [new Plugin({
      key: commentKey,
      state: {
        init: (_, state) => ({ ...EMPTY, deco: DecorationSet.empty }),
        apply (tr, prev, _old, state) {
          const meta = tr.getMeta(commentKey)
          if (!meta && !tr.docChanged) return prev
          const next = { ...prev, ...(meta || {}) }
          if (!(meta && 'draft' in meta) && next.draft && tr.docChanged) {
            const from = tr.mapping.map(next.draft.from, 1)
            const to = tr.mapping.map(next.draft.to, -1)
            next.draft = to > from ? { from, to } : null
          }
          next.deco = build(state.doc, next)
          return next
        }
      },
      props: {
        decorations (state) { return this.getState(state).deco },
        // A click on highlighted text opens its thread; again on the same
        // words opens the next thread there.
        handleClick (view, pos) {
          if (!options.onOpen) return false
          const ids = threadsAt(view.state, pos)
          if (!ids.length) return false
          const { selected } = commentKey.getState(view.state)
          const i = ids.indexOf(selected)
          options.onOpen(ids[i < 0 ? 0 : (i + 1) % ids.length])
          return false
        },
        transformPasted (slice, view) {
          const { all } = commentKey.getState(view.state) || EMPTY
          return new Slice(keepKnown(slice.content, all), slice.openStart, slice.openEnd)
        }
      }
    })]
  }
})

// Where each thread's text starts and ends in the editor's JSON, for
// exports: the first and last text nodes with its mark (code blocks aside,
// as they go out as plain lines), and the document's first text node for
// threads whose text was deleted.
export function commentAnchors (json) {
  const first = new Map()
  const last = new Map()
  let firstText = null
  const walk = (n) => {
    for (const c of n.content || []) {
      if (c.type === 'codeBlock') continue
      if (c.type !== 'text') { walk(c); continue }
      if (!firstText) firstText = c
      for (const m of c.marks || []) {
        const id = m.type === 'comment' && m.attrs && m.attrs.thread
        if (!id) continue
        if (!first.has(id)) first.set(id, c)
        last.set(id, c)
      }
    }
  }
  walk(json)
  return { first, last, firstText }
}

// The JSON without comment marks (PDF and printing).
export function withoutComments (json) {
  const walk = (n) => {
    const out = { ...n }
    if (n.marks) out.marks = n.marks.filter((m) => m.type !== 'comment')
    if (n.content) out.content = n.content.map(walk)
    return out
  }
  return walk(json)
}

// A comment's author as an exported file shows it: the name from the file
// it came in with, else the member's name now.
export const authorOf = (c, nameOf) => (c.from || (c.author && nameOf(c.author)) || 'Someone')

// A comment's start and end markers in a file's text while it is imported
// (docFiles.js, commentsFromMarkers).
export const commentStart = (key) => '\uE011' + key + '\uE013'
export const commentEnd = (key) => '\uE012' + key + '\uE013'

// Mark a range with a thread, outside undo (undoing typing does not take a
// comment's highlight away).
export function markThread (editor, from, to, thread) {
  const type = editor.schema.marks.comment
  if (!type || to <= from) return false
  editor.view.dispatch(editor.state.tr.addMark(from, to, type.create({ thread })).setMeta('addToHistory', false))
  return true
}

// Take a thread's mark off everywhere (its thread was deleted).
export function unmarkThread (editor, thread) {
  const type = editor.schema.marks.comment
  const ranges = threadRanges(editor.state.doc).get(thread)
  if (!type || !ranges) return
  const tr = editor.state.tr
  for (const r of ranges) tr.removeMark(r.from, r.to, type.create({ thread }))
  editor.view.dispatch(tr.setMeta('addToHistory', false))
}

// The document's text with the position of each character, blocks joined
// by '\n' (no position) and inline nodes that are not text as '￼'.
function textWithPositions (doc) {
  let text = ''
  const at = []
  let started = false
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      if (started) { text += '\n'; at.push(-1) }
      started = true
      return true
    }
    if (node.isText) {
      for (let i = 0; i < node.text.length; i++) at.push(pos + i)
      text += node.text
      return false
    }
    if (node.isInline) { text += '￼'; at.push(pos); return false }
    return true
  })
  return { text, at }
}

// Restoring an old version (History.jsx) puts back that version's text,
// which has no marks for threads made after it. For each thread marked in
// `before` and in `known` but not in `after`, find each of its ranges' text
// in `after` (the match nearest where it was) and give the ranges to mark
// again: [{ from, to, thread }]. Text the old version does not have stays
// unmarked, and its thread shows as deleted text.
export function lostThreadRanges (before, after, known) {
  const had = threadRanges(before)
  const has = threadRanges(after)
  const { text, at } = textWithPositions(after)
  const out = []
  for (const [thread, list] of had) {
    if (has.has(thread) || (known && !known.has(thread))) continue
    for (const r of list) {
      const want = before.textBetween(r.from, r.to, '\n', '￼')
      if (!want.trim()) continue
      let best = -1
      for (let i = text.indexOf(want); i >= 0; i = text.indexOf(want, i + 1)) {
        if (best < 0 || Math.abs(at[i] - r.from) < Math.abs(at[best] - r.from)) best = i
      }
      if (best < 0) continue
      const end = best + want.length - 1
      out.push({ from: at[best], to: at[end] + 1, thread })
    }
  }
  return out
}

// After a restore, mark the threads' text again (lostThreadRanges), outside
// undo like markThread.
export function keepThreadsAfter (editor, before) {
  const type = editor.schema.marks.comment
  if (!type) return 0
  const { all } = commentKey.getState(editor.state) || EMPTY
  const ranges = lostThreadRanges(before, editor.state.doc, all.size ? all : null)
  if (!ranges.length) return 0
  const tr = editor.state.tr
  for (const r of ranges) tr.addMark(r.from, r.to, type.create({ thread: r.thread }))
  editor.view.dispatch(tr.setMeta('addToHistory', false))
  return ranges.length
}
