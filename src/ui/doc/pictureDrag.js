// Picture groups in the editor (proposals/2026-12-01-picture-snapping.md):
// how a group draws, and dragging a picture with the mouse to snap it into a
// half, a quarter, a new column or row, an empty space, or onto the text.
// The arithmetic is in pictureGroup.js.

import { PictureGroup } from './extensions.js'
import { normalize, placeIn, addEdge, fillCell, swap, removeItem, zoneAt, freeCells } from './pictureGroup.js'
import { haptic } from '../haptic.js'

const GRID_KEYS = ['col', 'row', 'colSpan', 'rowSpan']
const DRAG_PX = 6
const OUTSIDE_PX = 24

// The layout of a group node, keys being the pictures' indexes.
export function groupLayout (node) {
  const items = []
  node.forEach((child, _, i) => items.push({ key: i, col: child.attrs.col, row: child.attrs.row, colSpan: child.attrs.colSpan, rowSpan: child.attrs.rowSpan }))
  return normalize({ cols: node.attrs.cols, rows: node.attrs.rows, items })
}

// Does this transaction put a picture group in? (Version 5.)
export function addsPictureGroup (tr) {
  let found = false
  for (const step of tr.steps) {
    if (found || !step.slice) continue
    step.slice.content.descendants((n) => { if (n.type.name === 'pictureGroup') found = true; return !found })
  }
  return found
}

const clean = (attrs) => { const a = { ...attrs }; for (const k of GRID_KEYS) a[k] = null; return a }

// The group's view: a grid sized from cols and rows, the pictures placed by
// the tidied layout (so two people's overlapping moves still draw), and the
// empty spaces drawn dashed while editing.
export const PictureGroupView = PictureGroup.extend({
  addNodeView () {
    return ({ node, editor, getPos }) => {
      let current = node
      const dom = document.createElement('div')
      dom.className = 'doc-picture-group'
      // The bottom edge's handle sets the group's height; a double click
      // goes back to automatic.
      const sizer = document.createElement('div')
      sizer.className = 'dpg-height'
      sizer.contentEditable = 'false'
      sizer.title = 'Drag to change the height. Double click for automatic.'
      sizer.setAttribute('aria-hidden', 'true')
      const setHeight = (height) => {
        const pos = getPos()
        if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, height }))
      }
      sizer.addEventListener('pointerdown', (e) => {
        if (!editor.isEditable || e.button > 0) return
        e.preventDefault()
        e.stopPropagation()
        const r = dom.getBoundingClientRect()
        const y0 = e.clientY
        let pct = null
        const move = (ev) => {
          pct = Math.round(Math.max(10, Math.min(300, (r.height + ev.clientY - y0) / r.width * 100)))
          dom.style.aspectRatio = '100 / ' + pct
        }
        const up = () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          if (pct) setHeight(pct)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      })
      sizer.addEventListener('dblclick', (e) => { e.preventDefault(); if (editor.isEditable) setHeight(null) })
      const grid = document.createElement('div')
      grid.className = 'dpg-grid'
      const slots = document.createElement('div')
      slots.className = 'dpg-slots'
      slots.setAttribute('aria-hidden', 'true')
      slots.contentEditable = 'false'
      dom.append(grid, slots, sizer)

      const place = () => {
        const l = groupLayout(current)
        const tracks = (el) => {
          el.style.gridTemplateColumns = 'repeat(' + l.cols + ', minmax(0, 1fr))'
          el.style.gridTemplateRows = 'repeat(' + l.rows + ', minmax(0, 1fr))'
        }
        tracks(grid)
        tracks(slots)
        dom.style.aspectRatio = current.attrs.height ? '100 / ' + current.attrs.height : (l.cols * 3) + ' / ' + (l.rows * 2)
        const kids = [...grid.children]
        for (const t of l.items) {
          const el = kids[t.key]
          if (el) el.style.gridArea = (t.row + 1) + ' / ' + (t.col + 1) + ' / span ' + t.rowSpan + ' / span ' + t.colSpan
        }
        slots.innerHTML = ''
        if (editor.isEditable) {
          for (const c of freeCells(l)) {
            const s = document.createElement('div')
            s.className = 'dpg-slot'
            s.style.gridArea = (c.row + 1) + ' / ' + (c.col + 1)
            s.textContent = 'Empty space'
            slots.append(s)
          }
        }
      }
      // The pictures' own views are drawn after this one, so place them
      // once they are in.
      const later = () => queueMicrotask(place)
      later()
      return {
        dom,
        contentDOM: grid,
        update (next) {
          if (next.type !== current.type) return false
          current = next
          later()
          return true
        },
        stopEvent: (e) => sizer.contains(e.target),
        ignoreMutation: (m) => m.type === 'attributes' || slots.contains(m.target) || sizer.contains(m.target)
      }
    }
  }
})

// --- dragging -----------------------------------------------------------------

// The document position of a block's view.
function posOf (view, el) {
  let found = null
  view.state.doc.descendants((n, p) => {
    if (found != null) return false
    if (view.nodeDOM(p) === el) { found = p; return false }
    return n.type.name === 'pictureGroup' || !n.isTextblock
  })
  return found
}

// Where a drop would go: the group or single picture under the pointer (or
// just outside its edge), as { el, pos, node, rect, layout, key, zone }.
function targetAt (view, x, y, from) {
  const blocks = [...view.dom.querySelectorAll('.doc-picture-group, .doc-picture-block')]
    .filter((el) => !(el.classList.contains('doc-picture-block') && el.closest('.doc-picture-group')))
  let best = null
  for (const el of blocks) {
    const r = el.getBoundingClientRect()
    const isGroup = el.classList.contains('doc-picture-group')
    // A single picture's zones are on its frame, not the whole line.
    const box = isGroup ? r : (el.querySelector('.doc-picture-frame') || el).getBoundingClientRect()
    const pad = isGroup ? OUTSIDE_PX : 0
    if (x < box.left - pad || x > box.right + pad || y < box.top - pad || y > box.bottom + pad) continue
    const pos = posOf(view, el)
    if (pos == null) continue
    const node = view.state.doc.nodeAt(pos)
    if (!isGroup && pos === from.pos && !from.group) return null // itself, alone
    const layout = isGroup ? groupLayout(node) : normalize({ cols: 1, rows: 1, items: [{ key: 0 }] })
    const key = from.group && from.group.pos === pos ? from.index : 'new'
    const fx = (x - box.left) / box.width
    const fy = (y - box.top) / box.height
    const zone = zoneAt(layout, isGroup ? fx : Math.max(0, Math.min(1, fx)), isGroup ? fy : Math.max(0, Math.min(1, fy)), { key, small: window.innerWidth < 400 })
    if (!zone || zone.kind === 'none' || (!isGroup && zone.kind === 'swap')) continue
    best = { el, pos, node, box, isGroup, layout, key, zone }
    break
  }
  return best
}

// The new layout for a drop, or null if it cannot go there.
function dropLayout (t) {
  const z = t.zone
  if (z.kind === 'zone') return placeIn(t.layout, t.key, z.z)
  if (z.kind === 'edge') return addEdge(t.layout, t.key, z.side)
  if (z.kind === 'cell') return fillCell(t.layout, t.key, z.col, z.row)
  if (z.kind === 'swap' && t.key !== 'new') return swap(t.layout, t.key, z.with)
  return null
}

// A group node from a layout; `pics` maps each key to its image node.
function buildGroup (schema, layout, pics) {
  if (layout.items.length === 1) return schema.nodes.image.create(clean(pics(layout.items[0].key).attrs))
  const kids = layout.items.map((t) => schema.nodes.image.create({ ...pics(t.key).attrs, col: t.col, row: t.row, colSpan: t.colSpan, rowSpan: t.rowSpan }))
  return schema.nodes.pictureGroup.create({ cols: layout.cols, rows: layout.rows, height: null }, kids)
}

// Carry out a drop. `from`: { pos, node, group: { pos, node } | null, index }.
function drop (view, from, target, x, y) {
  const { state } = view
  const schema = state.schema
  const tr = state.tr
  if (target) {
    const layout = dropLayout(target)
    if (!layout) return false
    // Keep document order: the pictures already there, then the new one. A
    // single picture as the target is key 0.
    const rank = (k) => (k === 'new' ? Infinity : k)
    const ordered = { ...layout, items: [...layout.items].sort((a, b) => rank(a.key) - rank(b.key)) }
    const pics = (k) => (k === 'new' ? from.node : target.isGroup ? target.node.child(k) : target.node)
    const group = buildGroup(schema, ordered, pics)
    if (from.group && from.group.pos === target.pos) {
      tr.replaceWith(target.pos, target.pos + target.node.nodeSize, group)
    } else {
      // Take the picture out of where it was, then put the group in.
      removeFrom(tr, schema, from)
      const p = tr.mapping.map(target.pos)
      const n = tr.doc.nodeAt(p)
      tr.replaceWith(p, p + n.nodeSize, group)
    }
  } else {
    // Onto the text: on its own line at the nearest place between blocks.
    const at = view.posAtCoords({ left: x, top: y })
    if (!at) return false
    const plain = schema.nodes.image.create(clean(from.node.attrs))
    removeFrom(tr, schema, from)
    const $p = tr.doc.resolve(tr.mapping.map(at.pos))
    let insert = $p.depth ? $p.after(1) : $p.pos
    if ($p.depth && $p.parentOffset === 0 && $p.parent.isTextblock) insert = $p.before(1)
    tr.insert(insert, plain)
  }
  view.dispatch(tr.scrollIntoView())
  return true
}

function removeFrom (tr, schema, from) {
  if (from.pos == null) return // a new picture, not in the document yet
  if (!from.group) { tr.delete(from.pos, from.pos + from.node.nodeSize); return }
  const g = from.group.node
  const left = removeItem(groupLayout(g), from.index)
  const pics = (k) => g.child(k)
  const node = left.items.length ? buildGroup(schema, left, pics) : null
  if (node) tr.replaceWith(from.group.pos, from.group.pos + g.nodeSize, node)
  else tr.delete(from.group.pos, from.group.pos + g.nodeSize)
}

// The green area and its label, over the target.
function zoneBox () {
  const zone = document.createElement('div')
  zone.className = 'dpg-zone'
  const label = document.createElement('b')
  zone.append(label)
  zone.hidden = true
  document.body.append(zone)
  return {
    el: zone,
    show (target) {
      if (!target) { zone.hidden = true; return }
      const [a, b, c, d] = target.zone.box
      const r = target.box
      Object.assign(zone.style, { left: r.left + a * r.width + 'px', top: r.top + b * r.height + 'px', width: (c - a) * r.width + 'px', height: (d - b) * r.height + 'px' })
      label.textContent = target.zone.label
      zone.hidden = false
    },
    remove () { zone.remove() }
  }
}

// Files dragged in from the computer: the zones show over pictures and
// groups as they would for a picture already in the document, and the drop
// is remembered by its block and zone while the files are stored.
const NEW = { pos: null, node: null, group: null, index: null }
let fileZone = null
export function fileDragOver (view, event) {
  const t = targetAt(view, event.clientX, event.clientY, NEW)
  if (!fileZone) fileZone = zoneBox()
  fileZone.show(t)
  return t
}
export function fileDragEnd () {
  if (fileZone) fileZone.remove()
  fileZone = null
}
export function fileDropTarget (view, event) {
  const t = targetAt(view, event.clientX, event.clientY, NEW)
  fileDragEnd()
  return t ? { el: t.el, zone: t.zone } : null
}

// Put a new picture node into a remembered drop: the zone if it still fits,
// else the group's first empty space, else a new column. False if the
// block is gone.
export function dropNewPicture (view, aim, node) {
  const pos = posOf(view, aim.el)
  if (pos == null) return false
  const cur = view.state.doc.nodeAt(pos)
  if (!cur) return false
  const isGroup = cur.type.name === 'pictureGroup'
  const layout = isGroup ? groupLayout(cur) : normalize({ cols: 1, rows: 1, items: [{ key: 0 }] })
  const from = { ...NEW, node }
  const base = { el: aim.el, pos, node: cur, isGroup, layout, key: 'new' }
  for (const zone of [aim.zone, ...freeCells(layout).slice(0, 1).map((c) => ({ kind: 'cell', col: c.col, row: c.row })), { kind: 'edge', side: 'right' }]) {
    if (dropLayout({ ...base, zone })) return drop(view, from, { ...base, zone })
  }
  return false
}

// A drag of a picture already in the document: the ghost under the pointer,
// the zones, and the drop. `at` is where it started.
function dragSession (view, getPos, img) {
  const pos = getPos()
  if (typeof pos !== 'number') return null
  const node = view.state.doc.nodeAt(pos)
  if (!node) return null
  const $p = view.state.doc.resolve(pos)
  const inGroup = $p.parent.type.name === 'pictureGroup'
  const from = { pos, node, group: inGroup ? { pos: $p.before(), node: $p.parent } : null, index: inGroup ? $p.index() : null }
  const ghost = document.createElement('div')
  ghost.className = 'dpg-ghost'
  if (img && img.src) { const i = document.createElement('img'); i.src = img.src; i.alt = ''; ghost.append(i) }
  document.body.append(ghost)
  const zone = zoneBox()
  document.body.classList.add('dpg-dragging')
  let target = null
  return {
    move (x, y) {
      ghost.style.left = x + 'px'
      ghost.style.top = y + 'px'
      const t = targetAt(view, x, y, from)
      if ((t && t.zone.label) !== (target && target.zone.label)) haptic('select')
      target = t
      zone.show(target)
    },
    end (x, y, cancel) {
      ghost.remove()
      zone.remove()
      document.body.classList.remove('dpg-dragging')
      if (!cancel) drop(view, from, target, x, y)
    }
  }
}

// Start watching a mouse press on a picture; past a few pixels it becomes a
// drag that shows the zones, and the drop snaps the picture there.
export function pressPicture (editor, getPos, event, img) {
  if (!editor.isEditable || event.button > 0 || event.pointerType === 'touch') return
  const view = editor.view
  const x0 = event.clientX
  const y0 = event.clientY
  let session = null
  const move = (e) => {
    if (!session) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < DRAG_PX) return
      session = dragSession(view, getPos, img)
      if (!session) return finish()
    }
    e.preventDefault()
    session.move(e.clientX, e.clientY)
  }
  const finish = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('keydown', key)
  }
  const up = (e) => { finish(); if (session) session.end(e.clientX, e.clientY) }
  const key = (e) => { if (e.key === 'Escape') { finish(); if (session) session.end(0, 0, true) } }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('keydown', key)
}

// Phones: a long press on a picture picks it up (with a buzz), then it
// drags like the mouse; the grip of a selected picture (`wait` 0) at once. Moving before the press is long enough scrolls the
// page as usual.
const LONG_MS = 450
export function touchPicture (editor, getPos, event, img, wait = LONG_MS) {
  if (!editor.isEditable || event.touches.length !== 1) return
  const view = editor.view
  const t0 = event.touches[0]
  const x0 = t0.clientX
  const y0 = t0.clientY
  let session = null
  let last = { x: x0, y: y0 }
  const timer = setTimeout(() => {
    session = dragSession(view, getPos, img)
    if (!session) return finish()
    haptic('medium')
    session.move(last.x, last.y)
  }, wait)
  const move = (e) => {
    const t = e.touches[0]
    last = { x: t.clientX, y: t.clientY }
    if (!session) {
      if (Math.hypot(last.x - x0, last.y - y0) > 8) finish() // a scroll
      return
    }
    e.preventDefault()
    session.move(last.x, last.y)
  }
  const finish = () => {
    clearTimeout(timer)
    window.removeEventListener('touchmove', move)
    window.removeEventListener('touchend', up)
    window.removeEventListener('touchcancel', cancel)
  }
  const up = (e) => { finish(); if (session) { e.preventDefault(); session.end(last.x, last.y) } }
  const cancel = () => { finish(); if (session) session.end(0, 0, true) }
  window.addEventListener('touchmove', move, { passive: false })
  window.addEventListener('touchend', up, { passive: false })
  window.addEventListener('touchcancel', cancel)
}

// Delete the picture at pos; a group left with one picture becomes a plain
// picture again.
export function deletePicture (view, pos) {
  const { state } = view
  const node = state.doc.nodeAt(pos)
  if (!node) return
  const $p = state.doc.resolve(pos)
  const tr = state.tr
  if ($p.parent.type.name === 'pictureGroup') removeFrom(tr, state.schema, { pos, node, group: { pos: $p.before(), node: $p.parent }, index: $p.index() })
  else tr.delete(pos, pos + node.nodeSize)
  view.dispatch(tr)
  view.focus()
}
