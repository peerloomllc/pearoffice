import { ChartFrame } from './ChartFrame.jsx'
import React, { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { colName } from './a1.js'
import { linkOf, linkLabel } from './links.jsx'
import { textStyle, borderCss, hasBorder, neededHeight, inkOn, BASE_FONT_PX } from './cellStyle.js'
import { Funnel, CaretDown, CalendarBlank, Clock } from '@phosphor-icons/react'
import { SmartChip } from './chips.jsx'
import { CfIcon } from './cfIcons.jsx'
import { haptic } from '../haptic.js'
import { isMobile } from '../save.js'

const BASE_ROW_H = 24
const HEAD_H = 26
const ROWHEAD_W = 52
const DEFAULT_W = 100
const OVERSCAN = 6
export const MIN_ZOOM = 0.5
export const MAX_ZOOM = 2.5

// The cell under a finger or the mouse, also when a handle lies over it.
const cellUnder = (at) => document.elementsFromPoint(at.clientX, at.clientY).map((el) => el.closest('.cell')).find(Boolean)

// What a screen reader says after each move of the selection: "B4, 120, formula".
export function spoken ({ sel, range, merge, cell, chip, comment }) {
  const at = colName(sel.col) + sel.row
  if (!merge && (range.r1 !== range.r2 || range.c1 !== range.c2)) return colName(range.c1) + range.r1 + ' to ' + colName(range.c2) + range.r2 + ' selected'
  const formula = cell && String(cell.input || '')[0] === '='
  return [at, (chip && chip.text) || (cell && cell.display) || 'empty', formula && 'formula', comment && 'has a comment'].filter(Boolean).join(', ')
}

// Says it only when the selection moved, so not for what others type.
function ReadAloud ({ sel, range, ...at }) {
  const start = useRef(true)
  const text = useMemo(() => {
    if (start.current) { start.current = false; return '' }
    return spoken({ sel, range, ...at })
  }, [sel.row, sel.col, range.r1, range.c1, range.r2, range.c2]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div className='read-aloud' aria-live='polite'>{text}</div>
}

// Spreadsheet grid. Only the visible rows and columns are rendered, so large
// sheets stay fast. Headers are drawn outside the scroll area and moved with
// the scroll position.
export const Grid = forwardRef(function Grid (props, ref) {
  const { fontsLoaded, view, cells, sel, ext = sel, range, spillBox, editing, onSelect, onEdit, onEditChange, onEditKey, onEditBlur, onEditCaret = () => {}, onKeyDown, onHeaderMenu, onCellMenu = () => {}, onFill = null, charts = [], selectedChart = null, chartActions = null, onResize, onRowResize = () => {}, onCopy, onPaste, zoom = 1, onZoom, inputMode, hiddenRows = null, hiddenCols = null, unhideMarks = null, onUnhide = () => {}, onAutoFit = () => {}, filterHead = null, onFilterMenu = () => {}, commentMarks = null, onComment = () => {}, invalidCells = null, chipCells = null, smartChips = null, sheetId = null, dateAt = null, onDatePick = () => {}, cfStyles = null, dropdownAt = null, onDropdown = () => {}, others = [], onPoint = () => false, pointBox = null, onOpenLink = () => {}, corner = null } = props
  // Row height and column widths scale with the zoom (pinch on a phone);
  // stored widths stay unzoomed.
  const ROW_H = Math.round(BASE_ROW_H * zoom)
  const bodyRef = useRef(null)
  // Set by a header click: picking a whole column must not scroll up or
  // down, and a whole row must not scroll sideways.
  const headerPick = useRef(null)
  function pickHeader (kind) {
    headerPick.current = kind
    // Clicking the header already picked moves nothing; do not let the
    // mark skip a later, real move.
    setTimeout(() => { headerPick.current = null }, 0)
  }
  const [scroll, setScroll] = useState({ top: 0, left: 0, width: 800, height: 600 })
  const [drag, setDrag] = useState(null) // { col, startX, startW, w }
  const phone = isMobile() // touch handles for resizing a selected column or row
  const [rowDrag, setRowDrag] = useState(null) // { row, h } while a row is resized

  useImperativeHandle(ref, () => ({ focus: () => bodyRef.current && bodyRef.current.focus() }))

  // Drag to select a range.
  const dragging = useRef(false)
  const pointing = useRef(false) // dragging out a range into a formula
  const pointDragged = useRef(false)
  // Drag the fill handle: the cell the pointer is over, while dragging.
  const [fillTo, setFillTo] = useState(null)
  const filling = useRef(false)
  // Which way and how far a fill reaches: the longer stretch past the range.
  const fillPlan = (to) => {
    if (!to) return null
    const down = to.row - range.r2
    const up = range.r1 - to.row
    const right = to.col - range.c2
    const left = range.c1 - to.col
    const best = Math.max(down, up, right, left)
    if (best <= 0) return null
    if (best === down) return { dir: 'down', n: down }
    if (best === up) return { dir: 'up', n: up }
    if (best === right) return { dir: 'right', n: right }
    return { dir: 'left', n: left }
  }
  useEffect(() => {
    const up = () => {
      dragging.current = false
      pointing.current = false
      if (filling.current) {
        filling.current = false
        setFillTo((to) => {
          const plan = fillPlan(to)
          if (plan && onFill) onFill(plan.dir, plan.n)
          return null
        })
      }
    }
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  })

  // Copy, cut and paste while the grid (not an input) has focus.
  useEffect(() => {
    const mine = () => document.activeElement === bodyRef.current
    const copy = (e) => { if (mine()) onCopy(e, false) }
    const cut = (e) => { if (mine()) onCopy(e, true) }
    const paste = (e) => { if (mine()) onPaste(e) }
    document.addEventListener('copy', copy)
    document.addEventListener('cut', cut)
    document.addEventListener('paste', paste)
    return () => {
      document.removeEventListener('copy', copy)
      document.removeEventListener('cut', cut)
      document.removeEventListener('paste', paste)
    }
  }, [onCopy, onPaste])

  const widths = useMemo(() => {
    const w = new Array(view.cols + 1)
    for (let c = 1; c <= view.cols; c++) w[c] = Math.round((view.widths[c] || DEFAULT_W) * zoom)
    if (drag) w[drag.col] = drag.w
    // Hidden columns (proposals/2026-10-04-sheet-tools.md) take no space.
    if (hiddenCols) for (const c of hiddenCols) if (c <= view.cols) w[c] = 0
    return w
  }, [view.cols, view.widths, drag, zoom, hiddenCols])

  // colX[c] is the left edge of column c; colX[cols + 1] is the total width.
  const colX = useMemo(() => {
    const x = new Array(view.cols + 2)
    x[1] = 0
    for (let c = 1; c <= view.cols; c++) x[c + 1] = x[c] + widths[c]
    return x
  }, [widths, view.cols])

  // Row heights (proposals/2026-10-04-cell-formats.md): a stored height, or
  // tall enough for wrapped or larger text (measured here, never stored), or
  // the default. rowY[r] is the top of row r; rowY[rows + 1] the total.
  const rowH = useMemo(() => {
    const need = new Map()
    for (const cell of cells.values()) {
      const n = neededHeight(cell, view.widths[cell.col] || DEFAULT_W, BASE_ROW_H)
      if (n > (need.get(cell.row) || 0)) need.set(cell.row, n)
    }
    const h = new Array(view.rows + 2)
    for (let r = 1; r <= view.rows; r++) h[r] = Math.round(((view.heights && view.heights[r]) || need.get(r) || BASE_ROW_H) * zoom)
    if (rowDrag) h[rowDrag.row] = rowDrag.h
    // Rows this device's filter hides take no space.
    if (hiddenRows) for (const r of hiddenRows) if (r <= view.rows) h[r] = 0
    return h
  }, [cells, view.rows, view.heights, view.widths, zoom, rowDrag, hiddenRows, fontsLoaded])
  const rowY = useMemo(() => {
    const y = new Array(view.rows + 2)
    y[1] = 0
    for (let r = 1; r <= view.rows; r++) y[r + 1] = y[r] + rowH[r]
    return y
  }, [rowH, view.rows])
  // The row at a vertical position (zoomed pixels).
  const rowAt = (py) => {
    let lo = 1
    let hi = view.rows
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (rowY[mid] <= py) lo = mid; else hi = mid - 1 }
    return lo
  }
  const span = (r1, r2) => rowY[Math.min(r2, view.rows) + 1] - rowY[r1]
  // Merged cells: the top-left draws the whole block; the rest draw nothing.
  const merged = useMemo(() => {
    const top = new Map()
    const hidden = new Set()
    for (const m of view.merges || []) {
      top.set(m.r1 + ',' + m.c1, m)
      for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) hidden.add(r + ',' + c)
    }
    return { top, hidden }
  }, [view.merges])

  const totalW = colX[view.cols + 1]
  const totalH = rowY[view.rows + 1]

  useLayoutEffect(() => {
    const el = bodyRef.current
    const measure = () => setScroll((s) => ({ ...s, width: el.clientWidth, height: el.clientHeight }))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Pinch to zoom, keeping the point between the fingers in place.
  const pinch = useRef(null) // { d0, z0 } while two fingers are down
  const pinched = useRef(false) // a pinch happened since the last touch start
  // Long press opens a menu. Android fires contextmenu for it; iOS does not,
  // so a held, unmoved touch of half a second opens it here.
  const press = useRef(null) // { timer, x, y, fired }
  const longPress = (open) => ({
    onTouchStart: (e) => {
      if (e.touches.length !== 1) return
      const t = e.touches[0]
      const p = { x: t.clientX, y: t.clientY, fired: false }
      p.timer = setTimeout(() => { p.fired = true; haptic('press'); open(p.x, p.y) }, 500)
      if (press.current) clearTimeout(press.current.timer)
      press.current = p
    },
    onTouchMove: (e) => {
      const p = press.current
      const t = e.touches[0]
      if (p && t && Math.hypot(t.clientX - p.x, t.clientY - p.y) > 8) { clearTimeout(p.timer); p.moved = true }
    }
  })
  // Ends a press; true if it opened a menu (so the tap does nothing else).
  const endPress = () => {
    const p = press.current
    press.current = null
    if (!p) return false
    clearTimeout(p.timer)
    return p.fired
  }
  const anchor = useRef(null) // { x, y, from } to restore after a zoom
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
  function onTouchStart (e) {
    if (e.touches.length === 1) pinched.current = false
    if (e.touches.length === 2 && onZoom) { pinch.current = { d0: dist(e.touches), z0: zoom }; pinched.current = true }
  }
  function onTouchMove (e) {
    if (!pinch.current || e.touches.length !== 2) return
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinch.current.z0 * dist(e.touches) / pinch.current.d0))
    if (Math.abs(z - zoom) < 0.01) return
    const rect = bodyRef.current.getBoundingClientRect()
    anchor.current = {
      x: (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left,
      y: (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top,
      from: zoom
    }
    onZoom(z)
  }
  function onTouchEnd (e) {
    if (e.touches.length < 2) pinch.current = null
  }
  // Ctrl+scroll (or a trackpad pinch, which arrives as one) zooms around
  // the pointer.
  useEffect(() => {
    const el = bodyRef.current
    if (!el || !onZoom) return
    const wheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomRef.current * Math.exp(-e.deltaY / 300)))
      if (Math.abs(z - zoomRef.current) < 0.01) return
      const rect = el.getBoundingClientRect()
      anchor.current = { x: e.clientX - rect.left, y: e.clientY - rect.top, from: zoomRef.current }
      onZoom(Math.round(z * 100) / 100)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [onZoom])
  const zoomRef = useRef(zoom)
  useLayoutEffect(() => {
    const el = bodyRef.current
    // Zoomed from the buttons or keys: keep the top-left cell in place.
    const a = anchor.current || { x: 0, y: 0, from: zoomRef.current }
    zoomRef.current = zoom
    if (!el || a.from === zoom) return
    anchor.current = null
    const k = zoom / a.from
    el.scrollLeft = (el.scrollLeft + a.x) * k - a.x
    el.scrollTop = (el.scrollTop + a.y) * k - a.y
  }, [zoom])

  function onScroll () {
    const el = bodyRef.current
    setScroll((s) => ({ ...s, top: el.scrollTop, left: el.scrollLeft }))
  }

  // Frozen rows and columns, unless they would fill more than half the view.
  const wantRows = (view.freeze && view.freeze.rows) || 0
  const wantCols = (view.freeze && view.freeze.cols) || 0
  const fr = wantRows && rowY[wantRows + 1] <= scroll.height / 2 ? wantRows : 0
  const fc = wantCols && colX[wantCols + 1] <= scroll.width / 2 ? wantCols : 0
  const frozenH = fr ? rowY[fr + 1] : 0
  const frozenW = fc ? colX[fc + 1] : 0
  const inFrozen = (r, c) => r <= fr || c <= fc

  // Keep the moving corner of the selection in view, with room past it
  // for the fill handle.
  const EDGE = 8
  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const y = rowY[ext.row]
    const x = colX[ext.col]
    const w = widths[ext.col]
    const pick = headerPick.current
    headerPick.current = null
    // A frozen row or column is always in view; others must clear the frozen part.
    if (ext.row > fr && pick !== 'col') {
      if (y - frozenH < el.scrollTop) el.scrollTop = y - frozenH
      else if (y + rowH[ext.row] + EDGE > el.scrollTop + el.clientHeight) el.scrollTop = y + rowH[ext.row] + EDGE - el.clientHeight
    }
    if (ext.col > fc && pick !== 'row') {
      if (x - frozenW < el.scrollLeft) el.scrollLeft = x - frozenW
      else if (x + w + EDGE > el.scrollLeft + el.clientWidth) el.scrollLeft = x + w + EDGE - el.clientWidth
    }
    // Only when the selection moves: a pinch zoom must not snap back to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ext.row, ext.col])

  const firstRow = Math.max(1, rowAt(scroll.top) - OVERSCAN)
  const lastRow = Math.min(view.rows, rowAt(scroll.top + scroll.height) + OVERSCAN)
  let firstCol = 1
  while (firstCol < view.cols && colX[firstCol + 1] < scroll.left) firstCol++
  let lastCol = firstCol
  while (lastCol < view.cols && colX[lastCol] < scroll.left + scroll.width) lastCol++

  const rows = []
  for (let r = firstRow; r <= lastRow; r++) if (rowH[r] > 0) rows.push(r)
  const cols = []
  for (let c = firstCol; c <= lastCol; c++) if (widths[c] > 0) cols.push(c)

  function startResize (e, col) {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startW = widths[col]
    setDrag({ col, startX, startW, w: startW })
    const move = (ev) => setDrag({ col, startX, startW, w: Math.max(24, startW + ev.clientX - startX) })
    const up = (ev) => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      const w = Math.max(24, startW + ev.clientX - startX)
      setDrag(null)
      if (w !== startW) onResize(col, Math.round(w / zoom))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // On a phone the mouse-only edge strips are left out (a tap near a row's
  // edge landed on them and selected nothing); instead, the round handle on
  // a selected column's or row's edge. A
  // finger drags it, and the grid does not scroll meanwhile.
  function startTouchResize (e, kind, at) {
    e.stopPropagation()
    if (e.touches.length !== 1) return
    haptic('light')
    const col = kind === 'col'
    const start = col ? e.touches[0].clientX : e.touches[0].clientY
    const startSize = col ? widths[at] : rowH[at]
    const min = col ? 24 : 12
    const size = (t) => Math.max(min, startSize + (col ? t.clientX : t.clientY) - start)
    if (col) setDrag({ col: at, startX: start, startW: startSize, w: startSize })
    else setRowDrag({ row: at, h: startSize })
    const move = (ev) => {
      ev.preventDefault()
      const v = size(ev.touches[0])
      if (col) setDrag({ col: at, startX: start, startW: startSize, w: v })
      else setRowDrag({ row: at, h: v })
    }
    const end = (ev) => {
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', end)
      window.removeEventListener('touchcancel', end)
      const v = size(ev.changedTouches[0])
      if (col) { setDrag(null); if (v !== startSize) onResize(at, Math.round(v / zoom)) } else { setRowDrag(null); if (v !== startSize) onRowResize(at, Math.round(v / zoom)) }
    }
    window.addEventListener('touchmove', move, { passive: false })
    window.addEventListener('touchend', end)
    window.addEventListener('touchcancel', end)
  }
  const wholeCol = phone && range.r1 === 1 && range.r2 === view.rows
  const wholeRow = phone && range.c1 === 1 && range.c2 === view.cols

  function startRowResize (e, row) {
    e.preventDefault()
    e.stopPropagation()
    const startY = e.clientY
    const startH = rowH[row]
    setRowDrag({ row, h: startH })
    const move = (ev) => setRowDrag({ row, h: Math.max(12, startH + ev.clientY - startY) })
    const up = (ev) => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      const h = Math.max(12, startH + ev.clientY - startY)
      setRowDrag(null)
      if (h !== startH) onRowResize(row, Math.round(h / zoom))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  function colHead (c) {
    return (
      <div
        key={c}
        className={'col-head' + (c >= range.c1 && c <= range.c2 ? ' on' : '')}
        style={{ left: colX[c], width: widths[c] }}
        onClick={(e) => { pickHeader('col'); if (e.shiftKey) onSelect(view.rows, c, true); else { onSelect(1, c); onSelect(view.rows, c, true) } }}
        onContextMenu={(e) => { e.preventDefault(); onHeaderMenu('col', c, e.clientX, e.clientY) }}
        {...longPress((x, y) => onHeaderMenu('col', c, x, y))}
        onTouchEnd={(e) => { if (endPress()) e.preventDefault() }}
      >
        {colName(c)}
        {!phone && <span className='resize' title='Drag to resize; double-click to fit' onMouseDown={(e) => startResize(e, c)} onDoubleClick={(e) => { e.stopPropagation(); onAutoFit(c) }} onClick={(e) => e.stopPropagation()} />}
        {wholeCol && c === range.c2 && <span className='touch-resize col' aria-hidden='true' onTouchStart={(e) => startTouchResize(e, 'col', c)} onClick={(e) => e.stopPropagation()} />}
        {unhideMarks && unhideMarks.cols.has(c) && <button className='unhide-mark col' title='Show hidden columns' aria-label={'Show columns hidden before ' + colName(c)} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onUnhide('col', unhideMarks.cols.get(c)) }} />}
      </div>
    )
  }

  function rowHead (r) {
    return (
      <div
        key={r}
        className={'row-head' + (r >= range.r1 && r <= range.r2 ? ' on' : '') + (hiddenRows && hiddenRows.has(r - 1) ? ' after-hidden' : '')}
        style={{ top: rowY[r], height: rowH[r] }}
        onClick={(e) => { pickHeader('row'); if (e.shiftKey) onSelect(r, view.cols, true); else { onSelect(r, 1); onSelect(r, view.cols, true) } }}
        onContextMenu={(e) => { e.preventDefault(); onHeaderMenu('row', r, e.clientX, e.clientY) }}
        {...longPress((x, y) => onHeaderMenu('row', r, x, y))}
        onTouchEnd={(e) => { if (endPress()) e.preventDefault() }}
      >
        {r}
        {unhideMarks && unhideMarks.rows.has(r) && <button className='unhide-mark row' title='Show hidden rows' aria-label={'Show rows hidden above ' + r} onMouseDown={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onUnhide('row', unhideMarks.rows.get(r)) }} />}
        {wholeRow && r === range.r2 && <span className='touch-resize row' aria-hidden='true' onTouchStart={(e) => startTouchResize(e, 'row', r)} onClick={(e) => e.stopPropagation()} />}
        {!phone && <span className='row-resize' title='Drag to resize; double-click to fit' onMouseDown={(e) => startRowResize(e, r)} onDoubleClick={(e) => { e.stopPropagation(); onRowResize(r, null) }} onClick={(e) => e.stopPropagation()} />}
      </div>
    )
  }

  // Cells of one row, for a screen reader. The row has no box of its own
  // (display: contents), so the cells keep their place in the canvas.
  const rowOf = (r, list, key = r) => <div key={key} role='row' aria-rowindex={r} className='grid-row'>{list}</div>

  // One cell (or the whole of a merge, from its top-left). `under`: drawn
  // again in a frozen part above it, so a screen reader skips this one.
  function cellAt (r, c, under = false) {
        if (merged.hidden.has(r + ',' + c)) return null
        const m = merged.top.get(r + ',' + c)
        const cell = cells.get(r + ',' + c)
        // Conditional formatting (src/sheet/condFormat.js) go over the cell's own format.
        const cf = cfStyles && cfStyles.get(r + ',' + c)
        const fmt = cf ? { ...((cell && cell.fmt) || {}), ...cf } : (cell && cell.fmt) || {}
        const head = filterHead && r === filterHead.row && c >= filterHead.c1 && c <= filterHead.c2
        const link = linkOf(cell)
        const cls = 'cell' + (link ? ' link' : '') + (cf && cf.icon ? ' has-icon' : '') + (cell ? ' k-' + cell.kind : '') + (fmt.b ? ' b' : '') + (fmt.i ? ' i' : '') + (fmt.wrap ? ' wrap' : '') + (fmt.valign ? ' v-' + fmt.valign : '') + (head ? ' filter-head' : '') + (invalidCells && invalidCells.has(r + ',' + c) ? ' invalid' : '')
        const hasBtn = !editing && ((dateAt && dateAt.row === r && dateAt.col === c) || (dropdownAt && dropdownAt.row === r && dropdownAt.col === c))
        return (
          <div
            key={r + ',' + c}
            className={cls}
            style={{ top: rowY[r], height: m ? span(m.r1, m.r2) : rowH[r], left: colX[c], width: m ? colX[Math.min(m.c2, view.cols) + 1] - colX[c] : widths[c], paddingRight: hasBtn ? 36 : undefined, color: fmt.color || (link && !fmt.fill ? 'var(--pear-dark)' : inkOn(fmt.fill)), background: fmt.fill }}
            data-r={r}
            data-c={c}
            role='gridcell'
            aria-colindex={c}
            aria-rowspan={m ? m.r2 - m.r1 + 1 : undefined}
            aria-colspan={m ? m.c2 - m.c1 + 1 : undefined}
            aria-selected={r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2}
            aria-hidden={under || undefined}
            // While a formula is typed, the cell goes into it instead and the
            // editor keeps focus.
            onMouseDown={(e) => { if (link && (e.ctrlKey || e.metaKey) && !editing) { e.preventDefault(); onSelect(r, c, false); onOpenLink(r, c); return } if (onPoint(r, c, e.shiftKey, e.ctrlKey || e.metaKey)) { e.preventDefault(); pointing.current = true; return } dragging.current = true; onSelect(r, c, e.shiftKey) }}
            onMouseEnter={() => { if (pointing.current) onPoint(r, c, true); else if (filling.current) setFillTo({ row: r, col: c }); else if (dragging.current) onSelect(r, c, true) }}
            onDoubleClick={() => onEdit(r, c)}
            onContextMenu={(e) => { e.preventDefault(); onCellMenu(r, c, e.clientX, e.clientY) }}
            // Touch screens: tapping the cell that is already selected edits it.
            {...longPress((x, y) => onCellMenu(r, c, x, y))}
            onTouchEnd={(e) => {
              const tap = press.current && !press.current.moved
              if (endPress()) { e.preventDefault(); return }
              if (tap && !pinched.current && e.touches.length === 0 && onPoint(r, c, false)) { e.preventDefault(); return }
              if (!pinched.current && e.touches.length === 0 && sel.row === r && sel.col === c) { e.preventDefault(); onEdit(r, c) } }}
            title={link ? linkLabel(link) + ' (' + (/Mac/.test(navigator.platform) ? 'Cmd' : 'Ctrl') + '+click to open)' : cell && cell.volatile ? 'Changes on each device (time or random)' : cell && cell.blocked ? 'This answer cannot fill in. Select the cell to see why.' : cell && cell.stopped ? 'PearOffice stopped this formula. Select the cell to see why.' : undefined}
          >
            {cf && cf.bar && <span className='cf-bar' style={{ left: cf.bar.from * 100 + '%', width: Math.max(0, cf.bar.to - cf.bar.from) * 100 + '%', background: cf.bar.color }} />}
            {cf && cf.icon && <span className='cf-icon'><CfIcon set={cf.icon.set} index={cf.icon.index} size={Math.round(14 * zoom)} /></span>}
            {smartChips && smartChips.has(r + ',' + c)
              ? <span className='cell-text' style={textStyle({ ...fmt, color: undefined, u: false, s: false }, zoom)}><SmartChip chip={smartChips.get(r + ',' + c)} sheetId={sheetId} /></span>
              : chipCells && chipCells.has(r + ',' + c)
              ? <span className='cell-text' style={textStyle({ ...fmt, color: undefined, u: false, s: false }, zoom)}>{chipCells.get(r + ',' + c).map((x, i) => <span key={i} className={'chip chip-' + x.color}>{x.text}</span>)}</span>
              : <span className='cell-text' style={textStyle(link ? { ...fmt, u: true } : fmt, zoom)}>{cell && !(cf && cf.icon && cf.icon.iconOnly) ? cell.display : ''}</span>}
            {hasBorder(fmt) && <span className='cell-borders' style={{ borderTop: borderCss(fmt.bt), borderRight: borderCss(fmt.br), borderBottom: borderCss(fmt.bb), borderLeft: borderCss(fmt.bl) }} />}
            {commentMarks && commentMarks.has(r + ',' + c) && (() => {
              const t = commentMarks.get(r + ',' + c)
              return (
                <span
                  className={'comment-mark' + (t.resolved ? ' resolved' : '')}
                  role='button'
                  aria-label={'Comments on ' + colName(c) + r}
                  title={t.deleted ? 'Comment deleted' : t.text}
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchEnd={(e) => { e.stopPropagation(); e.preventDefault(); onComment(r, c) }}
                  onClick={(e) => { e.stopPropagation(); onComment(r, c) }}
                />
              )
            })()}
            {head && (
              <button
                className={'filter-button' + (filterHead.active.has(c) ? ' on' : '')}
                aria-label={'Filter column ' + colName(c)}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchEnd={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); const b = e.currentTarget.getBoundingClientRect(); onFilterMenu(c, b.left, b.bottom) }}
              >
                {filterHead.active.has(c) ? <Funnel size={12} weight='fill' /> : <CaretDown size={12} weight='bold' />}
              </button>
            )}
          </div>
        )
  }

  function editorAt () {
    return (
      <input
          className='editor'
          autoFocus
          aria-label='Edit cell'
          inputMode={inputMode}
          // The cell's width, growing with longer text (an input is otherwise
          // about 20 characters wide, wider than most columns).
          style={{ top: rowY[editing.row], left: colX[editing.col], width: 'max(' + widths[editing.col] + 'px, ' + (editing.value.length + 2) + 'ch)', height: rowH[editing.row], ...textStyle((cells.get(editing.row + ',' + editing.col) || {}).fmt, zoom), textAlign: undefined }}
          value={editing.value}
          onChange={(e) => { onEditChange(e.target.value, e.nativeEvent && e.nativeEvent.inputType); onEditCaret(e.target.selectionStart) }}
          onSelect={(e) => onEditCaret(e.target.selectionStart)}
          onKeyDown={onEditKey}
          onBlur={onEditBlur}
        />
    )
  }

  // Frozen rows and columns (proposals/2026-10-04-freeze-filter.md): sticky
  // layers at the start of the canvas, drawn over the rest as it scrolls. A
  // frozen part bigger than half the view is ignored on this device.
  function frozenLayers () {
    if (!fr && !fc) return null
    const visCols = cols.filter((c) => c > fc)
    const visRows = rows.filter((r) => r > fr)
    const frozenRows = []
    for (let r = 1; r <= fr; r++) if (rowH[r] > 0) frozenRows.push(r)
    const frozenCols = []
    for (let c = 1; c <= fc; c++) if (widths[c] > 0) frozenCols.push(c)
    const marks = (rr, cc) => {
      const inPane = (r, c) => rr(r) && cc(c)
      return (
        <>
          {(range.r1 !== range.r2 || range.c1 !== range.c2) && <div className='range' style={{ top: rowY[range.r1], left: colX[range.c1], width: colX[Math.min(range.c2, view.cols) + 1] - colX[range.c1], height: span(range.r1, range.r2) }} />}
          {inPane(sel.row, sel.col) && <div className='selection' style={{ top: rowY[sel.row], left: colX[sel.col], width: widths[sel.col], height: rowH[sel.row], zIndex: 2 }} />}
          {isEditingHere && inPane(editing.row, editing.col) && editorAt()}
          {dateAt && !editing && inPane(dateAt.row, dateAt.col) && rowH[dateAt.row] > 0 && dateButton()}
          {dropdownAt && !editing && inPane(dropdownAt.row, dropdownAt.col) && rowH[dropdownAt.row] > 0 && dropdownButton()}
        </>
      )
    }
    return (
      <>
        {fr > 0 && (
          <div className='frozen frozen-top' style={{ height: frozenH, width: totalW, marginBottom: -frozenH }}>
            {frozenRows.map((r) => rowOf(r, visCols.map((c) => cellAt(r, c))))}
            {marks((r) => r <= fr, (c) => c > fc)}
            {fc > 0 && (
              <div className='frozen frozen-corner' style={{ width: frozenW, height: frozenH }}>
                {frozenRows.map((r) => rowOf(r, frozenCols.map((c) => cellAt(r, c))))}
                {marks((r) => r <= fr, (c) => c <= fc)}
              </div>
            )}
          </div>
        )}
        {fc > 0 && (
          <div className='frozen frozen-left' style={{ width: frozenW, height: totalH, marginBottom: -totalH }}>
            {visRows.map((r) => rowOf(r, frozenCols.map((c) => cellAt(r, c))))}
            {marks((r) => r > fr, (c) => c <= fc)}
          </div>
        )}
      </>
    )
  }

  // The formula bar edits too; only draw the in-cell editor for grid edits.
  const isEditingHere = editing && editing.source !== 'bar' && ((editing.row >= firstRow && editing.row <= lastRow) || editing.row <= fr)

  function dateButton () {
    return (
      <button
        className='list-button'
        aria-label={dateAt.time ? 'Pick a time' : 'Pick a date'}
        style={{ top: rowY[dateAt.row] + (rowH[dateAt.row] - 22) / 2, left: colX[dateAt.col] + widths[dateAt.col] - 26 }}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); onDatePick() }}
      >
        {dateAt.time ? <Clock size={13} /> : <CalendarBlank size={13} />}
      </button>
    )
  }

  function dropdownButton () {
    return (
      <button
        className='list-button'
        aria-label='Pick from the list'
        style={{ top: rowY[dropdownAt.row] + (rowH[dropdownAt.row] - 22) / 2, left: colX[dropdownAt.col] + widths[dropdownAt.col] - 26 }}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); const b = e.currentTarget.getBoundingClientRect(); onDropdown(b.right, b.bottom) }}
      >
        <CaretDown size={12} weight='bold' />
      </button>
    )
  }

  return (
    <div className='grid' style={{ '--row-h': ROW_H + 'px', '--head-h': HEAD_H + 'px', '--rowhead-w': ROWHEAD_W + 'px', '--cell-font': Math.round(BASE_FONT_PX * zoom * 10) / 10 + 'px' }}>
      <div className='corner' />
      <div className='col-heads'>
        <div style={{ transform: `translateX(${-scroll.left}px)`, width: totalW, position: 'relative', height: '100%' }}>
          {cols.filter((c) => c > fc).map(colHead)}
        </div>
        {fc > 0 && <div className='frozen-heads' style={{ width: frozenW, height: '100%' }}>{Array.from({ length: fc }, (_, i) => i + 1).filter((c) => widths[c] > 0).map(colHead)}</div>}
      </div>
      <div className='row-heads'>
        <div style={{ transform: `translateY(${-scroll.top}px)`, height: totalH, position: 'relative' }}>
          {rows.filter((r) => r > fr).map(rowHead)}
        </div>
        {fr > 0 && <div className='frozen-heads' style={{ width: '100%', height: frozenH }}>{Array.from({ length: fr }, (_, i) => i + 1).filter((r) => rowH[r] > 0).map(rowHead)}</div>}
      </div>
      <div className='body' ref={bodyRef} tabIndex={0} onScroll={onScroll} onKeyDown={onKeyDown} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} aria-label='Spreadsheet' role='grid' aria-rowcount={view.rows} aria-colcount={view.cols} aria-multiselectable='true'>
        <div className='canvas' style={{ width: totalW, height: totalH }}>
          {frozenLayers()}
          {(view.merges || []).filter((m) => (m.r1 < firstRow || m.c1 < firstCol) && m.r2 >= firstRow && m.c2 >= firstCol && m.r1 <= lastRow && m.c1 <= lastCol).map((m) => rowOf(m.r1, cellAt(m.r1, m.c1, inFrozen(m.r1, m.c1)), m.r1 + ',' + m.c1))}
          {rows.map((r) => rowOf(r, cols.map((c) => cellAt(r, c, inFrozen(r, c)))))}
          {(range.r1 !== range.r2 || range.c1 !== range.c2) && (
            <div
              className='range'
              style={{ top: rowY[range.r1], left: colX[range.c1], width: colX[Math.min(range.c2, view.cols) + 1] - colX[range.c1], height: span(range.r1, range.r2) }}
            />
          )}
          {spillBox && (
            <div
              className='spill-outline'
              style={{ top: rowY[spillBox.r1], left: colX[spillBox.c1], width: colX[Math.min(spillBox.c2, view.cols) + 1] - colX[spillBox.c1], height: span(spillBox.r1, spillBox.r2) }}
            />
          )}
          {/* Where the others with this sheet open are (proposals/2026-10-05-presence.md). */}
          {others.filter((o) => rowH[o.row] > 0 && widths[o.col] > 0).map((o) => (
            <div key={o.key} className={'presence' + (o.editing ? ' typing' : '') + (o.row === 1 ? ' first-row' : '')} style={{ top: rowY[o.row], left: colX[o.col], width: widths[o.col], height: rowH[o.row], '--who': o.colour }}>
              <span className='presence-tag'>{o.label}{o.editing ? ' (typing)' : ''}</span>
            </div>
          ))}
          <div
            className='selection'
            style={(() => {
              const m = merged.top.get(sel.row + ',' + sel.col)
              return m
                ? { top: rowY[sel.row], left: colX[sel.col], width: colX[Math.min(m.c2, view.cols) + 1] - colX[sel.col], height: span(m.r1, m.r2), zIndex: 2 }
                : { top: rowY[sel.row], left: colX[sel.col], width: widths[sel.col], height: rowH[sel.row], zIndex: 2 }
            })()}
          />
          {charts.map((ch) => (
            <ChartFrame
              key={ch.id}
              chart={ch}
              zoom={zoom}
              rowY={rowY}
              rowAt={rowAt}
              colX={colX}
              cols={view.cols}
              rows={view.rows}
              selected={selectedChart === ch.id}
              actions={chartActions}
            />
          ))}
          {/* Mouse: drag this square to fill (series or copies). */}
          {onFill && (
            <div
              className='fill-handle'
              title='Drag to fill'
              style={{ top: rowY[Math.min(range.r2, view.rows) + 1] - 4, left: colX[Math.min(range.c2, view.cols) + 1] - 4 }}
              onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); filling.current = true; setFillTo(null) }}
            />
          )}
          {(() => {
            const plan = fillPlan(fillTo)
            if (!plan) return null
            const box = { ...range }
            if (plan.dir === 'down') box.r2 += plan.n
            if (plan.dir === 'up') box.r1 -= plan.n
            if (plan.dir === 'right') box.c2 += plan.n
            if (plan.dir === 'left') box.c1 -= plan.n
            return (
              <div
                className='fill-preview'
                style={{ top: rowY[Math.max(1, box.r1)], left: colX[Math.max(1, box.c1)], width: colX[Math.min(box.c2, view.cols) + 1] - colX[Math.max(1, box.c1)], height: span(Math.max(1, box.r1), box.r2) }}
              />
            )
          })()}
          {/* Touch screens: drag this handle to grow the selection, since a
              finger dragging across the grid scrolls it. */}
          <div
            className='range-handle'
            style={{ top: rowY[Math.min(range.r2, view.rows) + 1] - 9, left: colX[Math.min(range.c2, view.cols) + 1] - 9 }}
            onTouchStart={(e) => { e.stopPropagation() }}
            // touch-action: none (in the CSS) stops the page scrolling while
            // the handle is dragged.
            onTouchMove={(e) => {
              const cell = cellUnder(e.touches[0])
              if (cell) onSelect(Number(cell.dataset.r), Number(cell.dataset.c), true)
            }}
            // The handle covers a piece of the cells around it: a tap there
            // is meant for the cell.
            onMouseDown={(e) => {
              const cell = cellUnder(e)
              if (!cell) return
              if (onPoint(Number(cell.dataset.r), Number(cell.dataset.c), false)) e.preventDefault()
              else onSelect(Number(cell.dataset.r), Number(cell.dataset.c), false)
            }}
          />
          {/* The cells a formula being typed points at; on touch screens,
              drag its handle to make it a range. */}
          {pointBox && (
            <>
              <div
                className='point-box'
                style={{ top: rowY[pointBox.r1], left: colX[pointBox.c1], width: colX[Math.min(pointBox.c2, view.cols) + 1] - colX[pointBox.c1], height: span(pointBox.r1, pointBox.r2) }}
              />
              <div
                className='point-handle'
                style={{ top: rowY[Math.min(pointBox.r2, view.rows) + 1] - 9, left: colX[Math.min(pointBox.c2, view.cols) + 1] - 9 }}
                onTouchStart={(e) => { e.stopPropagation(); pointDragged.current = false }}
                onTouchMove={(e) => {
                  pointDragged.current = true
                  const cell = cellUnder(e.touches[0])
                  if (cell) onPoint(Number(cell.dataset.r), Number(cell.dataset.c), true)
                }}
                onTouchEnd={(e) => {
                  e.stopPropagation()
                  e.preventDefault()
                  const cell = !pointDragged.current && cellUnder(e.changedTouches[0])
                  if (cell) onPoint(Number(cell.dataset.r), Number(cell.dataset.c), false)
                }}
              />
            </>
          )}
          {isEditingHere && !inFrozen(editing.row, editing.col) && editorAt()}
          {dateAt && !editing && !inFrozen(dateAt.row, dateAt.col) && rowH[dateAt.row] > 0 && dateButton()}
          {dropdownAt && !editing && !inFrozen(dropdownAt.row, dropdownAt.col) && rowH[dropdownAt.row] > 0 && dropdownButton()}
        </div>
      </div>
      {corner}
      <ReadAloud
        sel={sel}
        range={range}
        merge={(view.merges || []).some((m) => m.r1 === range.r1 && m.c1 === range.c1 && m.r2 === range.r2 && m.c2 === range.c2)}
        cell={cells.get(sel.row + ',' + sel.col)}
        chip={smartChips && smartChips.get(sel.row + ',' + sel.col)}
        comment={!!commentMarks && commentMarks.has(sel.row + ',' + sel.col)}
      />
    </div>
  )
})
