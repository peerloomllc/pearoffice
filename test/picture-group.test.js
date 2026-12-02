// Picture groups (proposals/2026-12-01-picture-snapping.md): the drop rules,
// the overlap fix and the crop arithmetic in src/ui/doc/pictureGroup.js.

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const load = () => import(path.join(__dirname, '..', 'src', 'ui', 'doc', 'pictureGroup.js'))

// The grid as rows of keys, '.' for an empty space.
function grid (l) {
  const g = Array.from({ length: l.rows }, () => Array(l.cols).fill('.'))
  for (const t of l.items) {
    for (let r = t.row; r < t.row + t.rowSpan; r++) for (let c = t.col; c < t.col + t.colSpan; c++) g[r][c] = t.key
  }
  return g.map((r) => r.join('')).join('/')
}
const one = (key = 'a') => ({ cols: 1, rows: 1, items: [{ key, col: 0, row: 0, colSpan: 1, rowSpan: 1 }] })
const Q = { tl: { x0: 0, y0: 0, x1: 0.5, y1: 0.5 }, tr: { x0: 0.5, y0: 0, x1: 1, y1: 0.5 }, bl: { x0: 0, y0: 0.5, x1: 0.5, y1: 1 }, l: { x0: 0, y0: 0, x1: 0.5, y1: 1 }, b: { x0: 0, y0: 0.5, x1: 1, y1: 1 } }

test('halves split a picture, and the one in the way keeps the rest', async () => {
  const g = await load()
  const l = g.placeIn(one(), 'b', Q.l)
  assert.equal(grid(l), 'ba')
  assert.equal(grid(g.placeIn(l, 'c', Q.b)), 'ba/cc')
})

test('a corner on a single picture leaves an empty space', async () => {
  const g = await load()
  const l = g.placeIn(one(), 'b', Q.tl)
  assert.equal(grid(l), 'ba/.a')
  assert.deepEqual(g.freeCells(l).map((c) => [c.col, c.row]), [[0, 1]])
  assert.equal(grid(g.fillCell(l, 'c', 0, 1)), 'ba/ca')
})

test('a fully covered picture moves to empty space, then the grid grows', async () => {
  const g = await load()
  let l = g.placeIn(one(), 'b', Q.tl)
  l = g.fillCell(l, 'c', 0, 1)
  l = g.placeIn(l, 'd', Q.tr)
  assert.equal(grid(l), 'bd/ca')
  l = g.placeIn(l, 'e', Q.tr)
  assert.equal(grid(l), 'bed/cad')
  // twice as wide as tall: the next one gets a row
  l = g.addEdge(l, 'f', 'right')
  assert.equal(grid(l), 'bedf/cadf')
  l = g.placeIn(l, 'h', { x0: 0.5, y0: 0, x1: 1, y1: 1 })
  assert.equal(grid(l), 'behhf/cahhf/ddddf')
})

test('edges add a full column or row and the rest shrink', async () => {
  const g = await load()
  let l = g.placeIn(one(), 'b', Q.l)
  l = g.addEdge(l, 'c', 'right')
  assert.equal(grid(l), 'bac')
  l = g.addEdge(l, 'd', 'bottom')
  assert.equal(grid(l), 'bac/ddd')
  assert.equal(grid(g.addEdge(l, 'e', 'left')), 'ebac/eddd')
})

test('moving a picture already in the group frees its old place', async () => {
  const g = await load()
  let l = g.placeIn(one(), 'b', Q.l) // ba
  l = g.addEdge(l, 'c', 'bottom') // ba/cc
  l = g.placeIn(l, 'b', { x0: 0.5, y0: 0, x1: 1, y1: 0.5 })
  assert.equal(grid(l), 'ab/cc')
})

test('swap trades places; taking out closes up; one left fills the group', async () => {
  const g = await load()
  let l = g.addEdge(g.placeIn(one(), 'b', Q.l), 'c', 'bottom') // ba/cc
  assert.equal(grid(g.swap(l, 'b', 'c')), 'ca/bb')
  const s = g.swap(l, 'a', 'b')
  assert.equal(grid(s), 'ab/cc')
  l = g.removeItem(l, 'c')
  assert.equal(grid(l), 'ba')
  l = g.removeItem(l, 'b')
  assert.deepEqual([l.cols, l.rows, grid(l)], [1, 1, 'a'])
})

test('nothing grows past 6 by 6', async () => {
  const g = await load()
  let l = one('0')
  for (let i = 1; i < 6; i++) l = g.addEdge(l, String(i), 'right')
  assert.equal(l.cols, 6)
  assert.equal(g.addEdge(l, 'x', 'right'), null)
})

test('normalize fixes overlaps the same way in document order', async () => {
  const g = await load()
  // two people dropped two pictures on the same quarter at once
  const raw = { cols: 2, rows: 2, items: [{ key: 'a', col: 1, row: 0, colSpan: 1, rowSpan: 2 }, { key: 'b', col: 0, row: 0, colSpan: 1, rowSpan: 1 }, { key: 'c', col: 0, row: 0, colSpan: 1, rowSpan: 1 }] }
  const n = g.normalize(raw)
  assert.equal(grid(n), 'ba/ca')
  assert.deepEqual(g.normalize(n), n)
  // nonsense values are pulled into range
  const bad = g.normalize({ cols: 99, rows: -2, items: [{ key: 'a', col: 9, row: 'x', colSpan: 50, rowSpan: 0 }, { key: 'b' }] })
  assert.equal(bad.cols <= 6 && bad.rows <= 6, true)
  assert.equal(bad.items.length, 2)
})

test('zones: sides, corners, edges, empty space and swap', async () => {
  const g = await load()
  const l = g.placeIn(one(), 'b', Q.tl) // ba/.a
  assert.equal(g.zoneAt(l, 0.05, 0.5).label, 'Left half')
  assert.equal(g.zoneAt(l, 0.95, 0.05).label, 'Top right quarter')
  assert.equal(g.zoneAt(l, 1.1, 0.5).kind, 'edge')
  const cell = g.zoneAt(l, 0.3, 0.7)
  assert.deepEqual([cell.kind, cell.col, cell.row], ['cell', 0, 1])
  assert.deepEqual([g.zoneAt(l, 0.7, 0.5, { key: 'b' }).kind, g.zoneAt(l, 0.7, 0.5, { key: 'b' }).with], ['swap', 'a'])
  assert.equal(g.zoneAt(l, 0.7, 0.5, { key: 'a' }).kind, 'none')
  // small screens: no quarters and no left or top edge
  assert.equal(g.zoneAt(l, 0.05, 0.1, { small: true }).label, 'Left half')
  assert.equal(g.zoneAt(l, -0.1, 0.5, { small: true }), null)
})

test('crop: in range, and the picture always covers its space', async () => {
  const g = await load()
  assert.deepEqual(g.cleanCrop({ zoom: 9000, focusX: -5, focusY: 'x' }), { zoom: 400, focusX: 0, focusY: 50 })
  // a 4:3 picture in a square space at 100%: as tall as the space, centred
  let r = g.cropRect({}, 400, 300, 100, 100)
  assert.equal(Math.round(r.height), 100)
  assert.equal(Math.round(r.width), 133)
  assert.equal(Math.round(r.left), -17)
  // focus at the far right edge stops at the edge
  r = g.cropRect({ zoom: 200, focusX: 100, focusY: 0 }, 400, 300, 100, 100)
  assert.equal(Math.round(r.left), Math.round(100 - r.width))
  assert.equal(r.top, 0)
  for (const c of [{ zoom: 100 }, { zoom: 250, focusX: 10, focusY: 90 }, { zoom: 400, focusX: 0, focusY: 100 }]) {
    const k = g.cropRect(c, 300, 500, 160, 90)
    assert.ok(k.left <= 0 && k.top <= 0 && k.left + k.width >= 99.999 && k.top + k.height >= 99.999)
  }
})

test('dragging the crop moves the picture with the pointer, up to its edge', async () => {
  const g = await load()
  // a wide picture in a square: dragging right shows more of the left side
  const c = g.panCrop({ zoom: 100, focusX: 50, focusY: 50 }, 400, 200, 100, 100, 20, 0)
  assert.ok(c.focusX < 50)
  const before = g.cropRect({ focusX: 50 }, 400, 200, 100, 100).left
  const after = g.cropRect(c, 400, 200, 100, 100).left
  assert.ok(Math.abs(after - before - 20) < 1.5)
  // far past the edge stops at the edge
  assert.equal(g.panCrop({ focusX: 50 }, 400, 200, 100, 100, 500, 0).focusX, 0)
  // no room to move up or down at 100%: the height stays put
  assert.equal(g.panCrop({ focusY: 50 }, 400, 200, 100, 100, 0, 30).focusY, 50)
})

test('exports: crop edges, group boxes and fitting inside', async () => {
  const g = await load()
  // a 4:3 picture in a square at 100%: an eighth cut from each side
  const e = g.cropEdges({}, 400, 300, 100, 100)
  assert.ok(Math.abs(e.left - 12.5) < 0.01 && Math.abs(e.right - 12.5) < 0.01)
  assert.equal(e.top, 0)
  // at 200% centred, a quarter more off each side
  const z = g.cropEdges({ zoom: 200 }, 300, 300, 100, 100)
  assert.deepEqual([z.left, z.right, z.top, z.bottom].map(Math.round), [25, 25, 25, 25])
  const b = g.groupBoxes({ height: null }, { cols: 2, rows: 2, items: [{ key: 0, col: 0, row: 0, colSpan: 1, rowSpan: 2 }] }, 600)
  assert.equal(b.height, 400)
  assert.deepEqual(b.boxes[0], { key: 0, x: 0, y: 0, w: 300, h: 400 })
  assert.equal(g.groupBoxes({ height: 50 }, { cols: 1, rows: 1, items: [] }, 600).height, 300)
  assert.deepEqual(g.fitInside(400, 200, 100, 100), { w: 100, h: 50 })
})

test('a move inside the group lands where the zone showed, leaving empty space', async () => {
  const g = await load()
  let l = g.addEdge(g.placeIn(one(), 'b', Q.l), 'c', 'right') // bac
  l = g.placeIn(l, 'c', Q.tl)
  // the top left quarter is half the width, as previewed; the column c
  // left stays as empty space instead of stretching the others
  assert.equal(grid(l), 'ccca../bb.a..')
  // taking a picture out still closes up
  assert.equal(grid(g.removeItem(l, 'a')), 'ccc/bb.')
})

// Two people move different pictures into the same space at once
// (proposals/2026-12-01-picture-snapping.md, "Two people at once"): the Yjs
// copies agree, and both draw the same layout with no overlap.
test('two copies moving pictures at once draw the same group', async () => {
  const g = await load()
  const Y = require('yjs')
  const make = () => {
    const doc = new Y.Doc()
    const group = new Y.XmlElement('pictureGroup')
    group.setAttribute('cols', 2)
    group.setAttribute('rows', 2)
    const pics = [[0, 0, 1, 2], [1, 0, 1, 1], [1, 1, 1, 1]].map(([col, row, colSpan, rowSpan], i) => {
      const p = new Y.XmlElement('image')
      for (const [k, v] of Object.entries({ ref: 'p' + i, col, row, colSpan, rowSpan })) p.setAttribute(k, v)
      return p
    })
    group.insert(0, pics)
    doc.getXmlFragment('body').insert(0, [group])
    return doc
  }
  const a = make()
  const b = new Y.Doc()
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  const pic = (doc, i) => doc.getXmlFragment('body').get(0).get(i)
  // at the same moment: A moves picture 1 to the bottom right, B moves
  // picture 2 to the top right
  a.transact(() => { pic(a, 1).setAttribute('row', 1) })
  b.transact(() => { pic(b, 2).setAttribute('row', 0) })
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  const layoutOf = (doc) => {
    const grp = doc.getXmlFragment('body').get(0)
    const items = grp.toArray().map((p, key) => ({ key, col: p.getAttribute('col'), row: p.getAttribute('row'), colSpan: p.getAttribute('colSpan'), rowSpan: p.getAttribute('rowSpan') }))
    return g.normalize({ cols: grp.getAttribute('cols'), rows: grp.getAttribute('rows'), items })
  }
  const la = layoutOf(a)
  assert.deepEqual(la, layoutOf(b))
  assert.equal(la.items.length, 3)
  // no two pictures share a cell
  const cells = new Set()
  for (const t of la.items) {
    for (let r = t.row; r < t.row + t.rowSpan; r++) {
      for (let c = t.col; c < t.col + t.colSpan; c++) {
        assert.equal(cells.has(r + ':' + c), false)
        cells.add(r + ':' + c)
      }
    }
  }
})
