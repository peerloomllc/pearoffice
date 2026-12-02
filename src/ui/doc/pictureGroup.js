// Picture groups (proposals/2026-12-01-picture-snapping.md): pictures snapped
// into a grid like windows in Windows 11. This file is the arithmetic only,
// on plain objects, so it can be tested without an editor:
//
//   layout = { cols, rows, items: [{ key, col, row, colSpan, rowSpan }] }
//
// `items` is in document order. Cells no item covers are empty spaces. Every
// function returns a new layout and never changes the one it was given.

export const MAX_CELLS = 6 // a group is at most 6 by 6
export const ZOOM_MIN = 100
export const ZOOM_MAX = 400

const copy = (l) => ({ cols: l.cols, rows: l.rows, items: l.items.map((t) => ({ ...t })) })
const overlap = (a, b) => a.col < b.col + b.colSpan && b.col < a.col + a.colSpan && a.row < b.row + b.rowSpan && b.row < a.row + a.rowSpan
const area = (r) => r.colSpan * r.rowSpan
const gcd = (a, b) => (b ? gcd(b, a % b) : a)
const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d }

function scale (l, fx, fy) {
  l.cols *= fx
  l.rows *= fy
  for (const t of l.items) { t.col *= fx; t.colSpan *= fx; t.row *= fy; t.rowSpan *= fy }
}

// The empty unit cells, row by row.
export function freeCells (l) {
  const out = []
  for (let row = 0; row < l.rows; row++) {
    for (let col = 0; col < l.cols; col++) {
      const c = { col, row, colSpan: 1, rowSpan: 1 }
      if (!l.items.some((t) => overlap(t, c))) out.push(c)
    }
  }
  return out
}

// The biggest empty rectangle (the first one found on a tie), or null.
export function biggestFree (l) {
  let best = null
  for (const a of freeCells(l)) {
    for (let w = 1; a.col + w <= l.cols; w++) {
      for (let h = 1; a.row + h <= l.rows; h++) {
        const r = { col: a.col, row: a.row, colSpan: w, rowSpan: h }
        if (l.items.some((t) => overlap(t, r))) break
        if (!best || area(r) > area(best)) best = r
      }
    }
  }
  return best
}

// No space left for t: a new column the full height, or a new row the full
// width once the group is twice as wide as it is tall.
function grow (l, t) {
  if (l.cols >= l.rows * 2) {
    Object.assign(t, { col: 0, row: l.rows, colSpan: l.cols, rowSpan: 1 })
    l.rows++
  } else {
    Object.assign(t, { col: l.cols, row: 0, colSpan: 1, rowSpan: l.rows })
    l.cols++
  }
}

// Use the fewest cells and make a single picture fill the group; with
// `collapse`, close up empty columns and rows too. A drop into the group
// keeps them as empty spaces, so the picture lands where the zone showed.
function tidy (l, collapse = false) {
  if (!l.items.length) return { cols: 1, rows: 1, items: [] }
  for (const [pos, span, n] of collapse ? [['col', 'colSpan', 'cols'], ['row', 'rowSpan', 'rows']] : []) {
    for (let i = l[n] - 1; i >= 0; i--) {
      if (l.items.some((t) => t[pos] <= i && i < t[pos] + t[span])) continue
      for (const t of l.items) if (t[pos] > i) t[pos]--
      l[n]--
    }
  }
  let gx = l.cols
  let gy = l.rows
  for (const t of l.items) { gx = gcd(gcd(gx, t.col), t.colSpan); gy = gcd(gcd(gy, t.row), t.rowSpan) }
  scale(l, 1 / gx, 1 / gy)
  if (l.items.length === 1) {
    Object.assign(l.items[0], { col: 0, row: 0, colSpan: 1, rowSpan: 1 })
    l.cols = l.rows = 1
  }
  return l
}

const fits = (l) => l.cols <= MAX_CELLS && l.rows <= MAX_CELLS

// Make any layout drawable: whole numbers inside the grid, and in document
// order a picture that overlaps an earlier one (two people moved pictures
// at once) moves to the biggest empty space or a new column. Every copy of
// PearOffice gets the same answer from the same document.
export function normalize (raw) {
  const cols = int(raw && raw.cols, 1, MAX_CELLS, 1)
  const rows = int(raw && raw.rows, 1, MAX_CELLS, 1)
  const l = { cols, rows, items: [] }
  for (const it of (raw && raw.items) || []) {
    const t = { ...it }
    t.col = int(t.col, 0, cols - 1, 0)
    t.row = int(t.row, 0, rows - 1, 0)
    t.colSpan = int(t.colSpan, 1, cols - t.col, 1)
    t.rowSpan = int(t.rowSpan, 1, rows - t.row, 1)
    if (l.items.some((o) => overlap(o, t))) {
      const f = biggestFree(l)
      if (f) Object.assign(t, f)
      else grow(l, t)
    }
    l.items.push(t)
  }
  return tidy(l)
}

// Put picture `key` (in the group or new to it) into a share of the group,
// z = { x0, y0, x1, y1 }, each 0, 0.5 or 1. Pictures in the way keep the part
// not covered (the biggest rectangle of it), or move to the biggest empty
// space, or get a new column. Null if the result would pass 6 by 6.
export function placeIn (layout, key, z) {
  const l = copy(layout)
  const self = l.items.find((t) => t.key === key)
  l.items = l.items.filter((t) => t.key !== key)
  if (!l.items.length) return tidy({ cols: 1, rows: 1, items: [{ ...(self || {}), key, col: 0, row: 0, colSpan: 1, rowSpan: 1 }] })
  if ((z.x1 - z.x0) % 1 && l.cols % 2) scale(l, 2, 1)
  if ((z.y1 - z.y0) % 1 && l.rows % 2) scale(l, 1, 2)
  const T = { ...(self || {}), key, col: Math.round(z.x0 * l.cols), row: Math.round(z.y0 * l.rows), colSpan: Math.round((z.x1 - z.x0) * l.cols), rowSpan: Math.round((z.y1 - z.y0) * l.rows) }
  const moved = []
  l.items = l.items.filter((t) => {
    if (!overlap(t, T)) return true
    const left = { col: t.col, row: t.row, colSpan: T.col - t.col, rowSpan: t.rowSpan }
    const right = { col: T.col + T.colSpan, row: t.row, colSpan: t.col + t.colSpan - T.col - T.colSpan, rowSpan: t.rowSpan }
    const top = { col: t.col, row: t.row, colSpan: t.colSpan, rowSpan: T.row - t.row }
    const bottom = { col: t.col, row: T.row + T.rowSpan, colSpan: t.colSpan, rowSpan: t.row + t.rowSpan - T.row - T.rowSpan }
    // Full-height strips first, so a tie keeps the picture's height.
    const keep = [left, right, top, bottom].filter((r) => r.colSpan > 0 && r.rowSpan > 0).sort((a, b) => area(b) - area(a))
    if (keep.length) { Object.assign(t, keep[0]); return true }
    moved.push(t)
    return false
  })
  l.items.push(T)
  for (const t of moved) {
    const f = biggestFree(l)
    if (f) Object.assign(t, f)
    else grow(l, t)
    l.items.push(t)
  }
  const out = tidy(l)
  return fits(out) ? out : null
}

// A new column (left or right) or row (top or bottom) the full height or
// width of the group, for picture `key`. Null past 6 by 6.
export function addEdge (layout, key, side) {
  const l = copy(layout)
  const self = l.items.find((t) => t.key === key)
  l.items = l.items.filter((t) => t.key !== key)
  const base = tidy(l, true)
  if (!base.items.length) return tidy({ cols: 1, rows: 1, items: [{ ...(self || {}), key, col: 0, row: 0, colSpan: 1, rowSpan: 1 }] })
  const t = { ...(self || {}), key }
  if (side === 'left' || side === 'right') {
    if (side === 'left') for (const o of base.items) o.col++
    Object.assign(t, { col: side === 'left' ? 0 : base.cols, row: 0, colSpan: 1, rowSpan: base.rows })
    base.cols++
  } else {
    if (side === 'top') for (const o of base.items) o.row++
    Object.assign(t, { col: 0, row: side === 'top' ? 0 : base.rows, colSpan: base.cols, rowSpan: 1 })
    base.rows++
  }
  base.items.push(t)
  const out = tidy(base)
  return fits(out) ? out : null
}

// Picture `key` into the empty unit cell at col, row.
export function fillCell (layout, key, col, row) {
  const l = copy(layout)
  const self = l.items.find((t) => t.key === key)
  l.items = l.items.filter((t) => t.key !== key)
  const c = { col, row, colSpan: 1, rowSpan: 1 }
  if (l.items.some((t) => overlap(t, c))) return null
  l.items.push({ ...(self || {}), key, ...c })
  return tidy(l)
}

// Two pictures in the group trade places.
export function swap (layout, a, b) {
  const l = copy(layout)
  const A = l.items.find((t) => t.key === a)
  const B = l.items.find((t) => t.key === b)
  if (!A || !B) return null
  const keys = ['col', 'row', 'colSpan', 'rowSpan']
  const was = Object.fromEntries(keys.map((k) => [k, A[k]]))
  for (const k of keys) A[k] = B[k]
  Object.assign(B, was)
  return l
}

// Picture `key` taken out; empty columns and rows close up.
export function removeItem (layout, key) {
  const l = copy(layout)
  l.items = l.items.filter((t) => t.key !== key)
  return tidy(l, true)
}

const NAMES = { l: 'Left half', r: 'Right half', t: 'Top half', b: 'Bottom half', tl: 'Top left quarter', tr: 'Top right quarter', bl: 'Bottom left quarter', br: 'Bottom right quarter' }

// What a drop at (fx, fy) would do, the pointer as a share of the group's
// width and height (below 0 or above 1 is just outside it). `key` is the
// picture being dragged; `small` drops the quarters (narrow screens).
// Returns { kind, label, box: [x0, y0, x1, y1], ... } or null.
export function zoneAt (l, fx, fy, { key = null, small = false, band = 0.2 } = {}) {
  if (fx > 1) return { kind: 'edge', side: 'right', label: 'New column', box: [0.75, 0, 1, 1] }
  if (fy > 1) return { kind: 'edge', side: 'bottom', label: 'New row', box: [0, 0.75, 1, 1] }
  if (fx < 0) return small ? null : { kind: 'edge', side: 'left', label: 'New column', box: [0, 0, 0.25, 1] }
  if (fy < 0) return small ? null : { kind: 'edge', side: 'top', label: 'New row', box: [0, 0, 1, 0.25] }
  const L = fx < band
  const R = fx > 1 - band
  const T = fy < band
  const B = fy > 1 - band
  let k = (T ? 't' : B ? 'b' : '') + (L ? 'l' : R ? 'r' : '')
  if (small && k.length === 2) k = Math.min(fx, 1 - fx) < Math.min(fy, 1 - fy) ? k[1] : k[0]
  if (k) {
    const z = { x0: k.includes('r') ? 0.5 : 0, x1: k.includes('l') ? 0.5 : 1, y0: k.includes('b') ? 0.5 : 0, y1: k.includes('t') ? 0.5 : 1 }
    return { kind: 'zone', z, label: NAMES[k], box: [z.x0, z.y0, z.x1, z.y1] }
  }
  const col = Math.min(l.cols - 1, Math.floor(fx * l.cols))
  const row = Math.min(l.rows - 1, Math.floor(fy * l.rows))
  const hit = l.items.find((t) => col >= t.col && col < t.col + t.colSpan && row >= t.row && row < t.row + t.rowSpan)
  if (!hit) return { kind: 'cell', col, row, label: 'Fill this space', box: [col / l.cols, row / l.rows, (col + 1) / l.cols, (row + 1) / l.rows] }
  const box = [hit.col / l.cols, hit.row / l.rows, (hit.col + hit.colSpan) / l.cols, (hit.row + hit.rowSpan) / l.rows]
  if (hit.key === key) return { kind: 'none', label: '', box }
  return { kind: 'swap', with: hit.key, label: 'Swap', box }
}

// A picture's crop, kept in range: zoom 100 to 400 percent, focus (the point
// kept in the middle) 0 to 100 percent each way.
export function cleanCrop (a = {}) {
  return {
    zoom: int(a.zoom, ZOOM_MIN, ZOOM_MAX, ZOOM_MIN),
    focusX: int(a.focusX == null ? 50 : a.focusX, 0, 100, 50),
    focusY: int(a.focusY == null ? 50 : a.focusY, 0, 100, 50)
  }
}

// Where the picture sits in its space when it fills it, in percent of the
// space: the picture `pw` by `ph`, the space `cw` by `ch`. The same as the
// editor's CSS (object-fit: cover, object-position at the focus, then
// scale(zoom) around that point), so exports cut what the screen shows. The
// picture always covers the space.
export function cropRect (crop, pw, ph, cw, ch) {
  const c = cleanCrop(crop)
  const z = c.zoom / 100
  const cover = Math.max(cw / pw, ch / ph)
  const axis = (p, box, focus) => {
    const size = p * cover
    const o = (box * focus) / 100
    const at = o + ((box - size) * focus / 100 - o) * z
    return [at / box * 100, size * z / box * 100]
  }
  const [left, width] = axis(pw, cw, c.focusX)
  const [top, height] = axis(ph, ch, c.focusY)
  return { left, top, width, height }
}

// The CSS for a picture filling its space with this crop.
export function cropStyle (crop) {
  const c = cleanCrop(crop)
  return { objectFit: 'cover', objectPosition: c.focusX + '% ' + c.focusY + '%', transformOrigin: c.focusX + '% ' + c.focusY + '%', transform: c.zoom === 100 ? '' : 'scale(' + c.zoom / 100 + ')' }
}

// The crop after dragging the picture by (dx, dy) percent of its space, so
// the picture follows the pointer as far as covering allows.
export function panCrop (crop, pw, ph, cw, ch, dx, dy) {
  const c = cleanCrop(crop)
  const axis = (focus, delta, pick) => {
    if (!delta) return focus
    const at = (f) => pick(cropRect({ ...c, focusX: f, focusY: f }, pw, ph, cw, ch))
    // Offset falls as the focus rises; find the focus whose offset is
    // `delta` further along, by halving.
    if (Math.abs(at(0) - at(100)) < 0.01) return focus // no room this way
    const want = at(focus) + delta
    let lo = 0
    let hi = 100
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2
      if (at(mid) > want) lo = mid
      else hi = mid
    }
    return Math.round((lo + hi) / 2)
  }
  return {
    ...c,
    focusX: axis(c.focusX, dx, (r) => r.left),
    focusY: axis(c.focusY, dy, (r) => r.top)
  }
}

// For exports: how much of the picture the crop cuts away from each side, in
// percent of the picture (Word's srcRect, ODT's clip).
export function cropEdges (crop, pw, ph, cw, ch) {
  const r = cropRect(crop, pw, ph, cw, ch)
  const cut = (at, size) => [Math.max(0, -at / size * 100), Math.max(0, (at + size - 100) / size * 100)]
  const [left, right] = cut(r.left, r.width)
  const [top, bottom] = cut(r.top, r.height)
  return { left, top, right, bottom }
}

// For exports: the group laid out on a page `width` wide (any unit). The
// height is the group's own (percent of its width) or 2:3 cells; each
// picture gets its box and the size its picture is drawn at: the whole
// space when it fills it (cropped), or fitted inside when shown whole.
export function groupBoxes (group, layout, width) {
  const height = group.height ? width * group.height / 100 : width * (layout.rows * 2) / (layout.cols * 3)
  const colW = width / layout.cols
  const rowH = height / layout.rows
  const boxes = layout.items.map((t) => ({ key: t.key, x: t.col * colW, y: t.row * rowH, w: t.colSpan * colW, h: t.rowSpan * rowH }))
  return { width, height, colW, rowH, boxes }
}

// The size a picture `pw` by `ph` is drawn at inside a box `bw` by `bh` when
// shown whole.
export function fitInside (pw, ph, bw, bh) {
  const k = Math.min(bw / pw, bh / ph)
  return { w: pw * k, h: ph * k }
}
