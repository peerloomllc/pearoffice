// Smoke test part "doc-picture-groups": snapping pictures into a group
// (proposals/2026-12-01-picture-snapping.md). Three pictures on their own
// lines; the second dragged to the first one's left half makes a group; the
// third to the group's top right quarter; the zone label showing while
// dragging; the move to schema version 5; crop and zoom on one picture (drag
// inside, wheel, slider, Show whole, Reset); a file dropped past the right
// edge as a new column; a long press drag as on a phone; one dragged back
// out onto the text; zoom on that single picture; the group's height handle.
// PEAROFFICE_SMOKE_PICTURE_GROUP_SHOT=<png> saves the group.

module.exports = async function docPictureGroups (t) {
  const { js, step, waitFor, result, sleep } = t

  await js("document.querySelector('.sidebar .new-sheet').click()")
  await waitFor('kind choices', "!!document.querySelector('.kind-choice.kind-doc:not(:disabled)')")
  await js("document.querySelector('.kind-choice.kind-doc').click()")
  await waitFor('doc editor', "!!document.querySelector('.doc-body[contenteditable=\"true\"]')")
  const id = await js("window.pearoffice.call('sheet:list', {}).then((l) => l.find((x) => x.kind === 'doc').sheetId)")

  const add = (color) => js(`(async () => {
    const c = document.createElement('canvas')
    c.width = 300; c.height = 200
    const g = c.getContext('2d')
    g.fillStyle = ${JSON.stringify(color)}; g.fillRect(0, 0, 300, 200)
    g.fillStyle = '#ffffff'; g.fillRect(20, 20, 60, 40)
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'))
    const dt = new DataTransfer()
    dt.items.add(new File([blob], 'p.png', { type: 'image/png' }))
    const ed = document.querySelector('.doc-body').editor
    ed.commands.insertContentAt(ed.state.doc.content.size, { type: 'paragraph' })
    ed.commands.focus('end')
    const input = document.querySelector('.doc-tools .picture-input')
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  for (const [i, color] of ['#3b6e22', '#2a5d9a', '#b0482a'].entries()) {
    await add(color)
    await waitFor('picture ' + (i + 1), `document.querySelectorAll('.doc-body .doc-picture-frame img:not([hidden])').length === ${i + 1}`)
  }
  step('three pictures')

  // Drag picture n (in document order) to a point inside element `to`
  // given as shares of its box (fx, fy). Returns the zone label shown.
  const drag = (n, to, fx, fy) => js(`(async () => {
    const frames = document.querySelectorAll('.doc-body .doc-picture-frame')
    const f = frames[${n}].getBoundingClientRect()
    const target = ${to}.getBoundingClientRect()
    const x0 = f.left + f.width / 2, y0 = f.top + f.height / 2
    const x = target.left + target.width * ${fx}, y = target.top + target.height * ${fy}
    const o = (x, y) => ({ bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, button: 0, pointerType: 'mouse' })
    frames[${n}].dispatchEvent(new PointerEvent('pointerdown', o(x0, y0)))
    window.dispatchEvent(new PointerEvent('pointermove', o(x0 + 10, y0 + 10)))
    window.dispatchEvent(new PointerEvent('pointermove', o(x, y)))
    await new Promise((r) => setTimeout(r, 50))
    const z = document.querySelector('.dpg-zone')
    const label = z && !z.hidden ? z.textContent : null
    window.dispatchEvent(new PointerEvent('pointerup', o(x, y)))
    return label
  })()`)
  const layout = "(() => { const out = []; document.querySelector('.doc-body').editor.state.doc.forEach((n) => { if (n.type.name === 'pictureGroup') { const k = []; n.forEach((c) => k.push([c.attrs.col, c.attrs.row, c.attrs.colSpan, c.attrs.rowSpan].join(','))); out.push(n.attrs.cols + 'x' + n.attrs.rows + ':' + k.join(' ')) } else if (n.type.name === 'image') out.push('pic') }); return out.join(' | ') })()"

  // The second picture to the first one's left side.
  const first = "document.querySelectorAll('.doc-body .doc-picture-frame')[0]"
  const label1 = await drag(1, first, 0.08, 0.5)
  await waitFor('group made', "!!document.querySelector('.doc-body .doc-picture-group')")
  const l1 = await js(layout)
  if (label1 !== 'Left half' || l1 !== '2x1:1,0,1,1 0,0,1,1 | pic') throw new Error('first drop: ' + JSON.stringify({ label1, l1 }))
  step('left half makes a group')

  // The third picture to the group's top right corner.
  const group = "document.querySelector('.doc-body .doc-picture-group')"
  const label2 = await drag(2, group, 0.95, 0.06)
  await waitFor('three in the group', "document.querySelectorAll('.doc-body .doc-picture-group .doc-picture-frame').length === 3")
  const l2 = await js(layout)
  if (label2 !== 'Top right quarter' || l2 !== '2x2:1,1,1,1 0,0,1,2 1,0,1,1') throw new Error('second drop: ' + JSON.stringify({ label2, l2 }))
  step('top right quarter')
  await waitFor('version 5', `window.pearoffice.call('doc:state', { sheetId: ${JSON.stringify(id)}, withState: false }).then((s) => s.version === 5)`)
  step('schema version 5')
  await t.shot('PEAROFFICE_SMOKE_PICTURE_GROUP_SHOT', 300)

  // Crop and zoom: select the blue picture (the left half), drag inside it,
  // zoom with the wheel and the slider, Show whole, Reset.
  const attrsOf = (n) => `(() => { let k = 0, out = null; document.querySelector('.doc-body').editor.state.doc.descendants((node) => { if (node.type.name === 'image') { if (k === ${n}) out = node.attrs; k++ } }); return out })()`
  await js("(() => { const ed = document.querySelector('.doc-body').editor; let at = null, k = 0; ed.state.doc.descendants((n, p) => { if (n.type.name === 'image') { if (k === 1) at = p; k++ } }); ed.chain().focus().setNodeSelection(at).run() })()")
  await waitFor('crop controls', "!!document.querySelector('.picture-bubble .picture-zoom input') && !document.querySelector('.picture-bubble .picture-align-left') && getComputedStyle(document.querySelector('.doc-picture-block.ProseMirror-selectednode .doc-picture-grip')).display !== 'none'")
  await js(`(() => {
    const f = document.querySelector('.doc-picture-block.ProseMirror-selectednode .doc-picture-frame')
    const r = f.getBoundingClientRect()
    const o = (x, y) => ({ bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, button: 0, pointerType: 'mouse' })
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    f.dispatchEvent(new PointerEvent('pointerdown', o(x, y)))
    window.dispatchEvent(new PointerEvent('pointermove', o(x + 40, y)))
    window.dispatchEvent(new PointerEvent('pointerup', o(x + 40, y)))
  })()`)
  await waitFor('crop moved', `(${attrsOf(1)} || {}).focusX < 50 && document.querySelectorAll('.doc-body .doc-picture-group .doc-picture-frame').length === 3`)
  await js("(() => { const f = document.querySelector('.doc-picture-block.ProseMirror-selectednode .doc-picture-frame'); for (let i = 0; i < 3; i++) f.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 })) })()")
  await waitFor('wheel zoom saved', `(${attrsOf(1)} || {}).zoom > 120`)
  await js("(() => { const el = document.querySelector('.picture-bubble .picture-zoom input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '250'); el.dispatchEvent(new Event('input', { bubbles: true })) })()")
  await waitFor('slider zoom saved', `(${attrsOf(1)} || {}).zoom === 250`)
  await t.shot('PEAROFFICE_SMOKE_PICTURE_CROP_SHOT', 300)
  await js("document.querySelector('.picture-bubble .picture-fit').click()")
  await waitFor('show whole', `(${attrsOf(1)} || {}).fit === 'whole' && getComputedStyle(document.querySelector('.doc-picture-block.ProseMirror-selectednode img')).objectFit === 'contain'`)
  await js("document.querySelector('.picture-bubble .picture-crop-reset').click()")
  await waitFor('reset', `(() => { const a = ${attrsOf(1)} || {}; return !a.fit && !a.zoom && a.focusX == null })()`)
  step('crop and zoom')

  // A file from the computer dropped just past the group's right edge: a
  // new column, the zone showing while it is over the group.
  const fileLabel = await js(`(async () => {
    const c = document.createElement('canvas')
    c.width = 200; c.height = 300
    const g = c.getContext('2d')
    g.fillStyle = '#8a3aa0'; g.fillRect(0, 0, 200, 300)
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'))
    const dt = new DataTransfer()
    dt.items.add(new File([blob], 'drop.png', { type: 'image/png' }))
    const r = document.querySelector('.doc-body .doc-picture-group').getBoundingClientRect()
    const o = { bubbles: true, cancelable: true, clientX: r.right + 10, clientY: r.top + r.height / 2, dataTransfer: dt }
    const body = document.querySelector('.doc-body')
    body.dispatchEvent(new DragEvent('dragover', o))
    const z = document.querySelector('.dpg-zone')
    const label = z && !z.hidden ? z.textContent : null
    body.dispatchEvent(new DragEvent('drop', o))
    return label
  })()`)
  await waitFor('dropped file in the group', "document.querySelectorAll('.doc-body .doc-picture-group .doc-picture-frame').length === 4")
  const l3 = await js(layout)
  if (fileLabel !== 'New column' || l3 !== '3x2:1,1,1,1 0,0,1,2 1,0,1,1 2,0,1,2') throw new Error('file drop: ' + JSON.stringify({ fileLabel, l3 }))
  step('file dropped as a new column')

  // A long press on the new picture picks it up, as on a phone; it goes to
  // the group's top left quarter.
  await js(`(async () => {
    const f = document.querySelectorAll('.doc-body .doc-picture-group .doc-picture-frame')[3]
    const g = document.querySelector('.doc-body .doc-picture-group').getBoundingClientRect()
    const r = f.getBoundingClientRect()
    const touch = (x, y) => new Touch({ identifier: 1, target: f, clientX: x, clientY: y })
    const ev = (type, t, list) => new TouchEvent(type, { bubbles: true, cancelable: true, touches: list, targetTouches: list, changedTouches: [t] })
    const t0 = touch(r.left + r.width / 2, r.top + r.height / 2)
    f.dispatchEvent(ev('touchstart', t0, [t0]))
    await new Promise((res) => setTimeout(res, 600))
    const t1 = touch(g.left + g.width * 0.05, g.top + g.height * 0.05)
    window.dispatchEvent(ev('touchmove', t1, [t1]))
    window.dispatchEvent(ev('touchend', t1, []))
  })()`)
  // A quarter of three columns is one and a half: the grid doubles to fit.
  result.afterTouch = await js(layout)
  await waitFor('long press moved it', `(${layout}).split(' ')[3] === '0,0,3,1'`)
  result.afterTouch = await js(layout)
  step('long press drag')

  // One back out onto the text under the group.
  await js("(() => { const ed = document.querySelector('.doc-body').editor; for (const text of ['One', 'Two', 'Three', 'Below the pictures']) ed.commands.insertContentAt(ed.state.doc.content.size, { type: 'paragraph', content: [{ type: 'text', text }] }) })()")
  await sleep(100)
  const para = "[...document.querySelectorAll('.doc-body p')].find((p) => p.textContent === 'Below the pictures')"
  const label3 = await drag(2, para, 0.5, 0.5)
  await sleep(300)
  result.afterOut = { label3, layout: await js(layout) }
  await waitFor('three left in the group', "document.querySelectorAll('.doc-body .doc-picture-group .doc-picture-frame').length === 3 && document.querySelectorAll('.doc-body .doc-picture-frame').length === 4")
  result.pictureGroups = await js(layout)
  step('dragged out onto the text')

  // The picture now on its own zooms too, and keeps its shape.
  await js("(() => { const ed = document.querySelector('.doc-body').editor; let at = null; ed.state.doc.forEach((n, p) => { if (n.type.name === 'image') at = p }); ed.chain().focus().setNodeSelection(at).run() })()")
  await waitFor('zoom on a single picture', "!!document.querySelector('.picture-bubble .picture-zoom input') && !document.querySelector('.picture-bubble .picture-fit')")
  await js("(() => { const el = document.querySelector('.picture-bubble .picture-zoom input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '200'); el.dispatchEvent(new Event('input', { bubbles: true })) })()")
  const single = "(() => { let a = null; document.querySelector('.doc-body').editor.state.doc.forEach((n) => { if (n.type.name === 'image') a = n.attrs }); return a })()"
  await waitFor('single zoom saved', `(${single} || {}).zoom === 200 && !!document.querySelector('.doc-picture-block.croppable.ProseMirror-selectednode')`)
  await js("document.querySelector('.picture-bubble .picture-crop-reset').click()")
  await waitFor('single reset', `!(${single} || {}).zoom`)
  step('single picture zoom')

  // The group's height by its bottom handle; a double click for automatic.
  const height = "(() => { let h; document.querySelector('.doc-body').editor.state.doc.forEach((n) => { if (n.type.name === 'pictureGroup') h = n.attrs.height }); return h })()"
  await js(`(() => {
    const s = document.querySelector('.doc-body .dpg-height')
    const r = s.getBoundingClientRect()
    const o = (y) => ({ bubbles: true, cancelable: true, clientX: r.left + 5, clientY: y, pointerId: 1, button: 0, pointerType: 'mouse' })
    s.dispatchEvent(new PointerEvent('pointerdown', o(r.top)))
    window.dispatchEvent(new PointerEvent('pointermove', o(r.top + 120)))
    window.dispatchEvent(new PointerEvent('pointerup', o(r.top + 120)))
  })()`)
  await waitFor('taller group', `${height} > 40`)
  await js("document.querySelector('.doc-body .dpg-height').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))")
  await waitFor('automatic height', `${height} == null`)
  step('group height')
  await sleep(600)
  return true
}
