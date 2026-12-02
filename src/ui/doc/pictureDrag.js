// Picture groups in the editor (proposals/2026-12-01-picture-snapping.md):
// how a group draws, and dragging a picture with the mouse to snap it into a
// half, a quarter, a new column or row, an empty space, or onto the text.
// The arithmetic is in pictureGroup.js.

import { PictureGroup } from './extensions.js'
import { normalize, placeIn, addEdge, fillCell, swap, removeItem, zoneAt, freeCells } from './pictureGroup.js'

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
    return ({ node, editor }) => {
      let current = node
      const dom = document.createElement('div')
      dom.className = 'doc-picture-group'
      const grid = document.createElement('div')
      grid.className = 'dpg-grid'
      const slots = document.createElement('div')
      slots.className = 'dpg-slots'
      slots.setAttribute('aria-hidden', 'true')
      slots.contentEditable = 'false'
      dom.append(grid, slots)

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
        ignoreMutation: (m) => m.type === 'attributes' || slots.contains(m.target)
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
  if (!from.group) { tr.delete(from.pos, from.pos + from.node.nodeSize); return }
  const g = from.group.node
  const left = removeItem(groupLayout(g), from.index)
  const pics = (k) => g.child(k)
  const node = left.items.length ? buildGroup(schema, left, pics) : null
  if (node) tr.replaceWith(from.group.pos, from.group.pos + g.nodeSize, node)
  else tr.delete(from.group.pos, from.group.pos + g.nodeSize)
}

// Start watching a press on a picture; past a few pixels it becomes a drag
// that shows the zones, and the drop snaps the picture there.
export function pressPicture (editor, getPos, event, img) {
  if (!editor.isEditable || event.button > 0 || event.pointerType === 'touch') return
  const view = editor.view
  const x0 = event.clientX
  const y0 = event.clientY
  let ghost = null
  let zone = null
  let label = null
  let from = null
  let target = null

  const begin = () => {
    const pos = getPos()
    if (typeof pos !== 'number') return false
    const node = view.state.doc.nodeAt(pos)
    if (!node) return false
    const $p = view.state.doc.resolve(pos)
    const inGroup = $p.parent.type.name === 'pictureGroup'
    from = { pos, node, group: inGroup ? { pos: $p.before(), node: $p.parent } : null, index: inGroup ? $p.index() : null }
    ghost = document.createElement('div')
    ghost.className = 'dpg-ghost'
    if (img && img.src) { const i = document.createElement('img'); i.src = img.src; i.alt = ''; ghost.append(i) }
    zone = document.createElement('div')
    zone.className = 'dpg-zone'
    label = document.createElement('b')
    zone.append(label)
    zone.hidden = true
    document.body.append(ghost, zone)
    document.body.classList.add('dpg-dragging')
    return true
  }
  const move = (e) => {
    if (!from) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < DRAG_PX) return
      if (!begin()) return finish()
    }
    e.preventDefault()
    ghost.style.left = e.clientX + 'px'
    ghost.style.top = e.clientY + 'px'
    target = targetAt(view, e.clientX, e.clientY, from)
    if (!target) { zone.hidden = true; return }
    const [a, b, c, d] = target.zone.box
    const r = target.box
    Object.assign(zone.style, { left: r.left + a * r.width + 'px', top: r.top + b * r.height + 'px', width: (c - a) * r.width + 'px', height: (d - b) * r.height + 'px' })
    label.textContent = target.zone.label
    zone.hidden = false
  }
  const finish = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('keydown', key)
    if (ghost) ghost.remove()
    if (zone) zone.remove()
    document.body.classList.remove('dpg-dragging')
  }
  const up = (e) => {
    const was = from
    const t = target
    finish()
    if (was) drop(view, was, t, e.clientX, e.clientY)
  }
  const key = (e) => { if (e.key === 'Escape') { from = null; finish() } }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('keydown', key)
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
