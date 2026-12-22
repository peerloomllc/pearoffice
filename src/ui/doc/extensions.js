// Editor extensions of our own: paragraph formats kept as attributes on
// paragraphs and headings (indent, line spacing, space after, Title and
// Subtitle), and find and replace over the text.

import { Extension, Node, mergeAttributes } from '@tiptap/core'
import { okLink } from '../../shared/links.js'
import { isPearcalLink } from '../../shared/pearcal.js'
import { CHIP_COLORS, CHIP_NAMES } from '../../sheet/validation.js'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { NodeRange } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import { TextStyle, Color, FontSize, FontFamily } from '@tiptap/extension-text-style'
import { cssFamily, valueFromCss } from '../../shared/fonts.js'
import Highlight from '@tiptap/extension-highlight'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import TextAlign from '@tiptap/extension-text-align'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { CommentMark } from './commentMarks.js'

export const MAX_INDENT = 8
export const LINE_HEIGHTS = ['1', '1.15', '1.5', '2']
export const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36] // points
const BLOCKS = ['paragraph', 'heading']

// Set an attribute on every paragraph and heading in the selection.
function eachBlock (state, tr, fn) {
  const { from, to } = state.selection
  let changed = false
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!BLOCKS.includes(node.type.name)) return true
    const attrs = fn(node.attrs, node)
    if (attrs) { tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }); changed = true }
    return false
  })
  return changed
}

export const ParagraphFormat = Extension.create({
  name: 'paragraphFormat',
  priority: 50, // after lists and tables, which use Tab themselves

  addGlobalAttributes () {
    return [
      {
        types: BLOCKS,
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el) => Math.max(0, Math.min(MAX_INDENT, parseInt(el.getAttribute('data-indent'), 10) || 0)),
            renderHTML: (a) => (a.indent > 0 ? { 'data-indent': a.indent, style: 'margin-left: ' + a.indent * 2 + 'em' } : {})
          },
          lineHeight: {
            default: null,
            parseHTML: (el) => (LINE_HEIGHTS.includes(el.style.lineHeight) ? el.style.lineHeight : null),
            renderHTML: (a) => (a.lineHeight ? { style: 'line-height: ' + a.lineHeight } : {})
          },
          spaceAfter: {
            default: null,
            parseHTML: (el) => (el.getAttribute('data-space-after') === 'none' ? 'none' : null),
            renderHTML: (a) => (a.spaceAfter === 'none' ? { 'data-space-after': 'none' } : {})
          }
        }
      },
      {
        // Title and Subtitle are paragraph styles, as in Google Docs.
        types: ['paragraph'],
        attributes: {
          blockStyle: {
            default: null,
            keepOnSplit: false,
            parseHTML: (el) => (['title', 'subtitle'].includes(el.getAttribute('data-style')) ? el.getAttribute('data-style') : null),
            renderHTML: (a) => (a.blockStyle ? { 'data-style': a.blockStyle } : {})
          }
        }
      }
    ]
  },

  addCommands () {
    return {
      indent: (delta) => ({ state, tr, dispatch }) => {
        const ok = eachBlock(state, tr, (a) => {
          const n = Math.max(0, Math.min(MAX_INDENT, (a.indent || 0) + delta))
          return n === (a.indent || 0) ? null : { indent: n }
        })
        if (ok && dispatch) dispatch(tr)
        return ok
      },
      setLineHeight: (value) => ({ state, tr, dispatch }) => {
        const v = LINE_HEIGHTS.includes(value) && value !== '1.15' ? value : null
        const ok = eachBlock(state, tr, (a) => (a.lineHeight === v ? null : { lineHeight: v }))
        if (ok && dispatch) dispatch(tr)
        return true
      },
      toggleSpaceAfter: () => ({ state, tr, dispatch }) => {
        const $from = state.selection.$from
        const now = $from.parent.attrs.spaceAfter === 'none'
        eachBlock(state, tr, () => ({ spaceAfter: now ? null : 'none' }))
        if (dispatch) dispatch(tr)
        return true
      },
      // 'normal', 'title', 'subtitle' or 'h1' to 'h3'.
      setBlockStyle: (style) => ({ chain }) => {
        if (/^h[1-3]$/.test(style)) return chain().setHeading({ level: Number(style[1]) }).run()
        return chain().setParagraph().updateAttributes('paragraph', { blockStyle: style === 'normal' ? null : style }).run()
      }
    }
  },

  addKeyboardShortcuts () {
    const inList = () => this.editor.isActive('listItem') || this.editor.isActive('taskItem')
    return {
      Tab: () => {
        if (this.editor.isActive('table')) return false
        if (inList()) return true // the list could not go deeper; stay in the editor
        return this.editor.commands.indent(1) || true
      },
      'Shift-Tab': () => {
        if (this.editor.isActive('table')) return false
        if (inList()) return true
        return this.editor.commands.indent(-1) || true
      }
    }
  }
})

// --- pictures -----------------------------------------------------------------

// A picture (proposals/2026-10-06-document-images.md): a block node holding a
// reference to the bytes in a picture core (src/worklet/pictures.js), never
// the bytes. w and h are the picture's pixels, so the page lays out before
// it arrives; width is a percentage of the page (null: natural size); align
// is left, center or right; href is a link. Needs document schema version 2.
export const PICTURE_ALIGNS = ['left', 'center', 'right']
const num = (v) => { const n = parseInt(v, 10); return n > 0 ? n : null }
const cell = (v) => { const n = parseInt(v, 10); return n >= 0 && n < 6 ? n : null }
const pct = (v) => { const n = parseInt(v, 10); return n >= 0 && n <= 100 ? n : null }
const attr = (name, parse = (v) => v || null, key = name) => ({
  default: null,
  parseHTML: (el) => parse(el.getAttribute('data-' + name)),
  renderHTML: (a) => (a[key] == null ? {} : { ['data-' + name]: a[key] })
})

export const Picture = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes () {
    return {
      ref: attr('ref'),
      hash: attr('hash'),
      mime: attr('mime'),
      w: attr('w', num),
      h: attr('h', num),
      width: {
        default: null,
        parseHTML: (el) => { const n = num(el.getAttribute('data-width')); return n ? Math.max(10, Math.min(100, n)) : null },
        renderHTML: (a) => (a.width ? { 'data-width': a.width } : {})
      },
      align: {
        default: 'center',
        parseHTML: (el) => (PICTURE_ALIGNS.includes(el.getAttribute('data-align')) ? el.getAttribute('data-align') : 'center'),
        renderHTML: (a) => ({ 'data-align': a.align || 'center' })
      },
      alt: {
        default: '',
        parseHTML: (el) => el.getAttribute('alt') || '',
        renderHTML: (a) => (a.alt ? { alt: a.alt } : {})
      },
      // A link (proposals/2026-10-26-picture-links.md), checked with okLink.
      href: {
        default: null,
        parseHTML: (el) => okLink(el.getAttribute('data-href')),
        renderHTML: (a) => (okLink(a.href) ? { 'data-href': a.href } : {})
      },
      // In a picture group (proposals/2026-12-01-picture-snapping.md): its
      // place in the grid, whether it fills its space (cropped) or shows
      // whole, and the crop. Ignored outside a group, except the crop.
      col: attr('col', cell),
      row: attr('row', cell),
      colSpan: attr('col-span', num, 'colSpan'),
      rowSpan: attr('row-span', num, 'rowSpan'),
      fit: {
        default: null,
        parseHTML: (el) => (el.getAttribute('data-fit') === 'whole' ? 'whole' : null),
        renderHTML: (a) => (a.fit === 'whole' ? { 'data-fit': 'whole' } : {})
      },
      zoom: attr('zoom', (v) => { const n = num(v); return n ? Math.max(100, Math.min(400, n)) : null }),
      focusX: attr('focus-x', pct, 'focusX'),
      focusY: attr('focus-y', pct, 'focusY')
    }
  },

  parseHTML () {
    return [{ tag: 'img[data-ref]' }]
  },

  renderHTML ({ HTMLAttributes }) {
    return ['img', mergeAttributes({ class: 'doc-picture' }, HTMLAttributes)]
  }
})

// A picture group (proposals/2026-12-01-picture-snapping.md): pictures
// snapped into a grid of `cols` by `rows` cells, each picture's place in its
// own attributes. `height` is the group's height as a percentage of its
// width (null: automatic). Needs document schema version 5.
export const PICTURE_GROUPS_VERSION = 5 // docModel.PICTURE_GROUPS_VERSION
export const PictureGroup = Node.create({
  name: 'pictureGroup',
  group: 'block',
  content: 'image+',
  isolating: true,
  draggable: false,
  selectable: false,

  addAttributes () {
    const size = (name) => ({
      default: 1,
      parseHTML: (el) => { const n = parseInt(el.getAttribute('data-' + name), 10); return n >= 1 && n <= 6 ? n : 1 },
      renderHTML: (a) => ({ ['data-' + name]: a[name] || 1 })
    })
    return {
      cols: size('cols'),
      rows: size('rows'),
      height: attr('height', (v) => { const n = num(v); return n ? Math.max(10, Math.min(300, n)) : null })
    }
  },

  parseHTML () {
    return [{ tag: 'div[data-picture-group]' }]
  },

  renderHTML ({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-picture-group': '', class: 'doc-picture-group' }, HTMLAttributes), 0]
  }
})

// --- page breaks ---------------------------------------------------------------

// A manual page break (proposals/2026-12-04-document-page-layout.md): a
// block with nothing in it, drawn as a line labelled "Page break". PDF,
// printing and HTML start a new page there. Alt+Enter and Ctrl+Enter put one
// in at the cursor, at the top level only (not in a list, table or quote).
// Needs document schema version 6.
export const PAGE_BREAKS_VERSION = 6 // docModel.PAGE_BREAKS_VERSION
export const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  priority: 200, // its keys ahead of the hard break's Ctrl+Enter

  parseHTML () {
    return [
      { tag: 'div[data-page-break]' },
      // Another program's empty block that starts a page.
      { tag: 'div', getAttrs: (el) => (/page|always/.test((el.style && (el.style.breakBefore || el.style.pageBreakBefore)) || '') && !el.textContent.trim() && !el.children.length ? null : false) }
    ]
  },

  renderHTML () {
    return ['div', { 'data-page-break': '', class: 'doc-page-break', style: 'break-before:page;page-break-before:always' }]
  },

  renderText () {
    return '\n'
  },

  addCommands () {
    return {
      setPageBreak: () => ({ state, tr, dispatch }) => {
        const sel = state.selection
        const whole = sel instanceof NodeSelection
        // Inside a list, table or quote: not here.
        if (!whole && (sel.$from.depth !== 1 || sel.$to.depth !== 1)) return false
        if (!dispatch) return true
        const type = state.schema.nodes.pageBreak
        const para = state.schema.nodes.paragraph
        // After this block: a break, then a paragraph to type in unless one
        // follows already.
        const after = (end) => {
          tr.insert(end, type.create())
          const next = tr.doc.nodeAt(end + 1)
          if (!next || !next.isTextblock) tr.insert(end + 1, para.create())
          tr.setSelection(TextSelection.create(tr.doc, end + 2))
        }
        if (whole) after(sel.$to.depth === 0 ? sel.to : sel.$to.after(1))
        else {
          tr.deleteSelection()
          const $at = tr.selection.$from
          if ($at.parentOffset === 0) {
            const start = $at.before(1)
            tr.insert(start, type.create())
            tr.setSelection(TextSelection.create(tr.doc, start + 2))
          } else if ($at.parentOffset === $at.parent.content.size) after($at.after(1))
          else {
            // Split the block at the cursor; the break goes between the halves.
            tr.split($at.pos)
            const mid = $at.pos + 1
            tr.insert(mid, type.create())
            tr.setSelection(TextSelection.create(tr.doc, mid + 2))
          }
        }
        dispatch(tr.scrollIntoView())
        return true
      }
    }
  },

  addKeyboardShortcuts () {
    const remove = (dir) => () => {
      const { state, view } = this.editor
      const { selection } = state
      if (!selection.empty) return false
      const $c = selection.$from
      if ($c.depth !== 1) return false
      const back = dir < 0
      if (back ? $c.parentOffset !== 0 : $c.parentOffset !== $c.parent.content.size) return false
      const at = back ? $c.before(1) : $c.after(1)
      const $at = state.doc.resolve(at)
      const node = back ? $at.nodeBefore : $at.nodeAfter
      if (!node || node.type.name !== 'pageBreak') return false
      view.dispatch(state.tr.delete(back ? at - 1 : at, back ? at : at + 1))
      return true
    }
    return {
      'Alt-Enter': () => this.editor.commands.setPageBreak(),
      'Mod-Enter': () => this.editor.commands.setPageBreak(),
      'Ctrl-Enter': () => this.editor.commands.setPageBreak(), // Word's key on a Mac too
      Backspace: remove(-1),
      Delete: remove(1)
    }
  }
})

// Columns (proposals/2026-12-08-document-columns.md): a top-level block
// holding ordinary blocks set in 2 or 3 newspaper columns of equal width,
// balanced, with an optional line between. Not inside a list, table, quote
// or other columns (only the document holds it), and no page break inside.
// Needs document schema version 8.
export const COLUMNS_VERSION = 8 // docModel.COLUMNS_VERSION
export const COLUMN_GAP_MM = 12.7 // Word's default gap
export const COLUMN_LINE = '#9aa39a'
const COLUMN_BLOCKS = 'paragraph | heading | blockquote | bulletList | orderedList | taskList | codeBlock | horizontalRule | table | image | pictureGroup'
export const okColumnCount = (n) => (Number(n) === 3 ? 3 : 2)
export const columnStyle = (count, line) => 'column-count:' + okColumnCount(count) + ';column-gap:' + COLUMN_GAP_MM + 'mm;column-fill:balance;' + (line ? 'column-rule:1px solid ' + COLUMN_LINE + ';' : '')

// The columns block the selection is in: { node, pos } or null.
export function columnsAt (state) {
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'columns') return { node: $from.node(d), pos: $from.before(d) }
  const n = state.selection instanceof NodeSelection && state.selection.node
  return n && n.type.name === 'columns' ? { node: n, pos: state.selection.from } : null
}

// The whole document may hold columns; nothing else may.
const ColumnsDocument = Node.create({ name: 'doc', topNode: true, content: '(block | columns)+' })

export const Columns = Node.create({
  name: 'columns',
  group: 'columns',
  content: '(' + COLUMN_BLOCKS + ')+',
  defining: true,

  addAttributes () {
    return {
      count: { default: 2, parseHTML: (el) => okColumnCount(el.getAttribute('data-columns')), renderHTML: (a) => ({ 'data-columns': String(okColumnCount(a.count)) }) },
      line: { default: false, parseHTML: (el) => el.hasAttribute('data-column-line'), renderHTML: (a) => (a.line ? { 'data-column-line': '' } : {}) }
    }
  },

  parseHTML () {
    return [{ tag: 'div[data-columns]' }]
  },

  renderHTML ({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'doc-columns', style: columnStyle(node.attrs.count, node.attrs.line) }), 0]
  },

  addCommands () {
    return {
      // Two or three columns: the blocks the selection touches go into a
      // columns block, or the one it is in changes its count.
      setColumns: (count) => ({ state, tr, dispatch }) => {
        const n = okColumnCount(count)
        const inside = columnsAt(state)
        if (inside) {
          if (dispatch) dispatch(tr.setNodeMarkup(inside.pos, null, { ...inside.node.attrs, count: n }))
          return true
        }
        const { $from, $to } = state.selection
        const start = $from.depth ? $from.before(1) : $from.pos
        const end = $to.depth ? $to.after(1) : $to.pos
        if (end <= start) return false
        const type = state.schema.nodes.columns
        if (!type.validContent(state.doc.slice(start, end).content)) return false
        if (dispatch) dispatch(tr.wrap(new NodeRange(state.doc.resolve(start), state.doc.resolve(end), 0), [{ type, attrs: { count: n, line: false } }]).scrollIntoView())
        return true
      },
      // One column: the blocks come back out.
      unsetColumns: () => ({ state, tr, dispatch }) => {
        const inside = columnsAt(state)
        if (!inside) return false
        if (dispatch) dispatch(tr.replaceWith(inside.pos, inside.pos + inside.node.nodeSize, inside.node.content))
        return true
      },
      toggleColumnLine: () => ({ state, tr, dispatch }) => {
        const inside = columnsAt(state)
        if (!inside) return false
        if (dispatch) dispatch(tr.setNodeMarkup(inside.pos, null, { ...inside.node.attrs, line: !inside.node.attrs.line }))
        return true
      }
    }
  }
})

// Whether a transaction put columns in (made, pasted or restored).
export function addsColumns (tr) {
  let found = false
  for (const step of tr.steps) {
    if (found) continue
    if (step.slice) step.slice.content.descendants((n) => { if (n.type.name === 'columns') found = true; return !found })
    // A wrap is a ReplaceAroundStep whose slice holds the empty wrapper.
    if (step.structure && step.slice && step.slice.content.firstChild && step.slice.content.firstChild.type.name === 'columns') found = true
  }
  return found
}

// Whether a transaction put a page break in (typed, pasted or restored).
export function addsPageBreak (tr) {
  let found = false
  for (const step of tr.steps) {
    if (found || !step.slice) continue
    step.slice.content.descendants((n) => { if (n.type.name === 'pageBreak') found = true; return !found })
  }
  return found
}

// --- @ chips -----------------------------------------------------------------

// An @ chip (proposals/2026-10-26-document-chips.md): a person (identity
// key), a file or folder (id) or a date (YYYY-MM-DD), inline. `text` is the
// name when it went in, for exports and for a person who has left. Needs
// document schema version 3.
export const CHIP_KINDS = ['person', 'file', 'folder', 'date']
export const CHIPS_VERSION = 3 // docModel.CHIPS_VERSION
const CHIP_DATE = /^\d{4}-\d{2}-\d{2}$/
export function chipOk (a) {
  if (!a || !CHIP_KINDS.includes(a.kind)) return false
  if (a.kind === 'date') return CHIP_DATE.test(a.date || '')
  if (a.kind === 'person') return /^[0-9a-f]{64}$/.test(a.id || '')
  return /^[A-Za-z0-9_-]{1,64}$/.test(a.id || '')
}

// A date chip's date as shown: 27 Oct 2026, in the device's language.
export function chipDate (date) {
  const d = new Date(date + 'T00:00:00')
  return isNaN(d) ? String(date || '') : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}
export const chipText = (a) => (a.kind === 'date' ? chipDate(a.date) : a.text || (a.kind === 'person' ? 'Someone' : a.kind === 'file' ? 'A PearOffice file' : 'A folder'))
export const chipHref = (a) => (a.kind === 'file' || a.kind === 'folder' ? 'pearoffice://' + a.kind + '/' + a.id : null)

export const Chip = Node.create({
  name: 'chip',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes () {
    return {
      kind: { default: 'date', parseHTML: (el) => el.getAttribute('data-chip'), renderHTML: (a) => ({ 'data-chip': a.kind }) },
      id: { default: null, parseHTML: (el) => el.getAttribute('data-id') || null, renderHTML: (a) => (a.id ? { 'data-id': a.id } : {}) },
      date: { default: null, parseHTML: (el) => el.getAttribute('data-date') || null, renderHTML: (a) => (a.date ? { 'data-date': a.date } : {}) },
      text: { default: '', parseHTML: (el) => (el.textContent || '').slice(0, 200), renderHTML: () => ({}) }
    }
  },

  // Ahead of the link mark's a[href].
  parseHTML () {
    const ok = (el) => (chipOk({ kind: el.getAttribute('data-chip'), id: el.getAttribute('data-id'), date: el.getAttribute('data-date') }) ? null : false)
    return [{ tag: 'span[data-chip]', getAttrs: ok, priority: 100 }, { tag: 'a[data-chip]', getAttrs: ok, priority: 100 }]
  },

  // A file or folder chip is a link, so it pastes into other apps as one.
  renderHTML ({ node, HTMLAttributes }) {
    const href = chipHref(node.attrs)
    return [href ? 'a' : 'span', mergeAttributes({ class: 'doc-chip' }, href ? { href } : {}, HTMLAttributes), chipText(node.attrs)]
  },

  renderText ({ node }) {
    return chipText(node.attrs)
  }
})

// --- dropdowns ----------------------------------------------------------------

// A dropdown pill (proposals/2026-10-29-document-dropdowns.md): one of the
// document's lists of choices (lists.js) and the chosen item, or none yet.
// `text` and `color` are the item as last seen, for exports and for an item
// or list that is gone. Needs document schema version 4.
export const DROPDOWNS_VERSION = 4 // docModel.DROPDOWNS_VERSION
const LIST_ID = /^[A-Za-z0-9_-]{1,64}$/
export const dropdownText = (a) => (a.item && a.text) || 'Choose'

export const Dropdown = Node.create({
  name: 'dropdown',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes () {
    return {
      list: { default: '', parseHTML: (el) => el.getAttribute('data-dropdown') || '', renderHTML: (a) => ({ 'data-dropdown': a.list }) },
      item: { default: '', parseHTML: (el) => el.getAttribute('data-item') || '', renderHTML: (a) => (a.item ? { 'data-item': a.item } : {}) },
      text: { default: '', parseHTML: (el) => (el.getAttribute('data-item') ? (el.textContent || '').slice(0, 100) : ''), renderHTML: () => ({}) },
      color: { default: 'grey', parseHTML: (el) => (CHIP_NAMES.includes(el.getAttribute('data-color')) ? el.getAttribute('data-color') : 'grey'), renderHTML: (a) => ({ 'data-color': a.color }) }
    }
  },

  parseHTML () {
    return [{ tag: 'span[data-dropdown]', getAttrs: (el) => (LIST_ID.test(el.getAttribute('data-dropdown') || '') ? null : false), priority: 100 }]
  },

  renderHTML ({ node, HTMLAttributes }) {
    return ['span', mergeAttributes({ class: 'doc-dropdown chip chip-' + (node.attrs.item ? node.attrs.color : 'grey') }, HTMLAttributes), dropdownText(node.attrs)]
  },

  renderText ({ node }) {
    return node.attrs.item ? node.attrs.text : ''
  }
})

// The document's JSON with each chip made plain text (a link for a file or
// folder) and each chosen dropdown its text in the item's colours, for the
// exports. A dropdown with no choice goes out as nothing.
export function flattenChips (json) {
  const walk = (n) => {
    if (!n || !n.content) return n
    return { ...n, content: n.content.flatMap((c) => (c.type === 'chip' ? [chipAsText(c)] : c.type === 'dropdown' ? dropdownAsText(c) : [walk(c)])) }
  }
  return walk(json)
}
function dropdownAsText (c) {
  const a = c.attrs || {}
  if (!a.item || !a.text) return []
  const [fill, ink] = CHIP_COLORS[a.color] || CHIP_COLORS.grey
  const marks = (c.marks || []).filter((m) => m.type !== 'highlight' && m.type !== 'textStyle')
  return [{ type: 'text', text: a.text, marks: [...marks, { type: 'highlight', attrs: { color: fill } }, { type: 'textStyle', attrs: { color: ink } }] }]
}
function chipAsText (c) {
  const a = c.attrs || {}
  const href = chipOk(a) ? chipHref(a) : null
  return { type: 'text', text: chipText(a), ...(href ? { marks: [...(c.marks || []), { type: 'link', attrs: { href } }] } : c.marks ? { marks: c.marks } : {}) }
}

// The extensions that make up the document's schema. The editor adds its own
// (Collaboration, cursors, find, placeholder) on top; import and export use
// these alone, so both read and write the same nodes and marks.
export function documentExtensions () {
  return textExtensions({ tables: true, pictures: true, chips: true, dropdowns: true, pageBreaks: true, comments: true, columns: true })
}

// A slide's text box (proposals/2026-10-06-slides.md, Text boxes): the
// document's schema without headings, tables, code blocks and pictures.
export function slideExtensions () {
  return textExtensions({ starter: { heading: false, codeBlock: false } })
}

// Speaker notes: paragraphs, bold, italic and lists.
export function notesExtensions () {
  return [
    StarterKit.configure({
      undoRedo: false,
      trailingNode: false,
      heading: false,
      blockquote: false,
      codeBlock: false,
      code: false,
      horizontalRule: false,
      strike: false,
      underline: false,
      link: false
    })
  ]
}

// A link the editor keeps: TipTap's own check, and a pearcal: link only in
// one of its two exact forms.
export const linkAllowed = (url, ctx) => (/^\s*pearcal:/i.test(url || '') ? isPearcalLink(url) : ctx.defaultValidate(url))

// A person's own font is stored as 'font:<id>' and drawn with its CSS family,
// or Sans until it is here (proposals/2026-12-22-custom-fonts.md).
const SANS = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
const FileFont = FontFamily.extend({
  addGlobalAttributes () {
    return [{
      types: this.options.types,
      attributes: {
        fontFamily: {
          default: null,
          parseHTML: (el) => valueFromCss(el.style.fontFamily) || el.style.fontFamily,
          renderHTML: (a) => {
            if (!a.fontFamily) return {}
            const own = cssFamily(a.fontFamily)
            return { style: 'font-family: ' + (own ? own + ', ' + SANS : a.fontFamily) }
          }
        }
      }
    }]
  }
})

// Documents and slides share these, in this order.
function textExtensions ({ starter = {}, tables = false, pictures = false, chips = false, dropdowns = false, pageBreaks = false, comments = false, columns = false }) {
  return [
    columns && ColumnsDocument,
    columns && Columns,
    StarterKit.configure({
      ...(columns ? { document: false } : {}),
      undoRedo: false, // Collaboration's undo only undoes this person's edits
      trailingNode: false, // it would add a paragraph on every device at once
      // pearoffice:// links to a file or folder (TipTap refuses unknown
      // schemes), and pearcal:// links to an event or a day, which must fit
      // their exact pattern (shared/pearcal.js).
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['pearoffice', 'pearcal'], isAllowedUri: linkAllowed, shouldAutoLink: (url) => !/^pearcal:/i.test(url) || isPearcalLink(url) },
      ...starter
    }),
    TextStyle,
    Color,
    FontSize,
    FileFont,
    Highlight.configure({ multicolor: true }),
    TaskList,
    TaskItem.configure({ nested: true }),
    tables && TableKit.configure({ table: { resizable: false } }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Subscript,
    Superscript,
    ParagraphFormat,
    pictures && Picture,
    pictures && PictureGroup,
    chips && Chip,
    dropdowns && Dropdown,
    pageBreaks && PageBreak,
    comments && CommentMark
  ].filter(Boolean)
}

// --- find and replace -------------------------------------------------------

export const findKey = new PluginKey('find')

function escape (s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Every match of `query` in the text, as document positions. Text is read a
// block at a time, so a match can span bold and plain parts of a word.
export function findMatches (doc, query, matchCase) {
  if (!query) return []
  const re = new RegExp(escape(query), matchCase ? 'g' : 'gi')
  const out = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let text = ''
    const at = []
    node.forEach((child, offset) => {
      const start = pos + 1 + offset
      if (child.isText) {
        for (let i = 0; i < child.text.length; i++) at.push(start + i)
        text += child.text
      } else {
        at.push(start)
        text += '￼'
      }
    })
    re.lastIndex = 0
    let mt
    while ((mt = re.exec(text))) {
      if (!mt[0].length) { re.lastIndex++; continue }
      out.push({ from: at[mt.index], to: at[mt.index + mt[0].length - 1] + 1 })
    }
    return false
  })
  return out
}

const EMPTY = { query: '', matchCase: false, matches: [], index: -1 }

export const FindReplace = Extension.create({
  name: 'findReplace',

  addProseMirrorPlugins () {
    return [new Plugin({
      key: findKey,
      state: {
        init: () => EMPTY,
        apply (tr, prev, _old, state) {
          const meta = tr.getMeta(findKey)
          if (!meta && !tr.docChanged) return prev
          const query = meta && 'query' in meta ? meta.query : prev.query
          const matchCase = meta && 'matchCase' in meta ? meta.matchCase : prev.matchCase
          const matches = findMatches(state.doc, query, matchCase)
          let index = meta && 'index' in meta ? meta.index : prev.index
          if (!matches.length) index = -1
          else if (index < 0 || index >= matches.length) index = 0
          return { query, matchCase, matches, index }
        }
      },
      props: {
        decorations (state) {
          const { matches, index } = findKey.getState(state)
          if (!matches.length) return null
          return DecorationSet.create(state.doc, matches.map((x, i) => Decoration.inline(x.from, x.to, { class: i === index ? 'find-match current' : 'find-match' })))
        }
      }
    })]
  },

  addCommands () {
    return {
      setFind: (opts) => ({ tr, dispatch }) => {
        if (dispatch) dispatch(tr.setMeta(findKey, opts).setMeta('addToHistory', false))
        return true
      },
      // Move to the next (1) or previous (-1) match and show it.
      findStep: (dir) => ({ state, tr, dispatch }) => {
        const { matches, index } = findKey.getState(state)
        if (!matches.length) return false
        const i = (index + dir + matches.length) % matches.length
        if (dispatch) dispatch(tr.setMeta(findKey, { index: i }).setSelection(TextSelection.create(state.doc, matches[i].from, matches[i].to)).scrollIntoView())
        return true
      },
      replaceMatch: (by) => ({ state, tr, dispatch }) => {
        const { matches, index } = findKey.getState(state)
        if (index < 0) return false
        const m = matches[index]
        if (dispatch) {
          if (by) tr.insertText(by, m.from, m.to)
          else tr.delete(m.from, m.to)
          dispatch(tr.setMeta(findKey, { index }))
        }
        return true
      },
      replaceAll: (by) => ({ state, tr, dispatch }) => {
        const { matches } = findKey.getState(state)
        if (!matches.length) return false
        if (dispatch) {
          for (const m of [...matches].reverse()) {
            if (by) tr.insertText(by, m.from, m.to)
            else tr.delete(m.from, m.to)
          }
          dispatch(tr)
        }
        return true
      }
    }
  }
})

// --- change case --------------------------------------------------------------

export function changeCase (text, mode) {
  if (mode === 'upper') return text.toUpperCase()
  if (mode === 'lower') return text.toLowerCase()
  const lower = text.toLowerCase()
  if (mode === 'title') return lower.replace(/(^|[\s\-(["'“‘])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
  // Sentence case: the first letter, and the first after . ! or ?
  return lower.replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
}

// Change the case of the selected text, keeping its formatting. Each block is
// changed as a whole (so Sentence case knows where sentences start), then cut
// back into its formatted parts.
export function changeCaseCommand (mode) {
  return ({ state, tr, dispatch }) => {
    const { from, to, empty } = state.selection
    if (empty) return false
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return true
      const parts = []
      node.forEach((child, offset) => {
        if (!child.isText) return
        const start = pos + 1 + offset
        const a = Math.max(from, start)
        const b = Math.min(to, start + child.text.length)
        if (a < b) parts.push({ a, b, text: child.text.slice(a - start, b - start), marks: child.marks })
      })
      const whole = parts.map((p) => p.text).join('')
      const changed = changeCase(whole, mode)
      const same = changed.length === whole.length
      let i = 0
      for (const p of parts) {
        const next = same ? changed.slice(i, i + p.text.length) : changeCase(p.text, mode)
        i += p.text.length
        if (next !== p.text) tr.replaceWith(tr.mapping.map(p.a), tr.mapping.map(p.b), state.schema.text(next, p.marks))
      }
      return false
    })
    if (dispatch) dispatch(tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(from), tr.mapping.map(to))))
    return true
  }
}
