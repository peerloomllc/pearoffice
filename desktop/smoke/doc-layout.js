// Smoke test part "doc-layout": page breaks and formatting marks in a
// document (proposals/2026-12-04-document-page-layout.md). Alt+Enter and
// Ctrl+Enter put in a page break, Backspace takes one out, the toolbar's
// Page break and the @ menu's; the move to schema version 6; Show page
// breaks with a picture that does not fit pushed to page 2 and a manual
// break starting page 3, matching the exported PDF's pages (pdfinfo) on
// Letter and A4; Show formatting marks and Ctrl+Shift+8; the marks and page
// lines left out of a copy, a Markdown export and the printed page.
// PEAROFFICE_SMOKE_DOC_LAYOUT_SHOT=<png> saves the page with both views on.

const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

// Pages and page size in points, from pdfinfo, or by counting page objects.
function pdfPages (file) {
  try {
    const info = execFileSync('pdfinfo', [file], { encoding: 'utf8' })
    const size = /Page size:\s+([\d.]+) x ([\d.]+) pts/.exec(info)
    return { pages: Number(/Pages:\s+(\d+)/.exec(info)[1]), size: size ? Math.round(size[1]) + 'x' + Math.round(size[2]) : '' }
  } catch {
    const text = fs.readFileSync(file).toString('latin1')
    return { pages: (text.match(/\/Type\s*\/Page(?!s)/g) || []).length, size: '' }
  }
}

module.exports = async function docLayout (t) {
  const { wc, js, step, waitFor, type, key, sendMod, more, waitFile, downloads, dataDir, result, sleep, shot } = t
  const blocks = "(() => { const out = []; document.querySelector('.doc-body').editor.state.doc.forEach((n) => out.push(n.type.name + (n.isTextblock ? ':' + n.textContent : ''))); return out.join('|') })()"
  const caretAt = (text, end) => js(`(() => {
    const ed = document.querySelector('.doc-body').editor
    let at = null
    ed.state.doc.forEach((n, off) => { if (at === null && n.isTextblock && n.textContent === ${JSON.stringify(text)}) at = off + 1 + (${end ? 'n.content.size' : '0'}) })
    ed.commands.setTextSelection(at)
    ed.commands.focus()
  })()`)
  const keyWith = async (keyCode, modifiers) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
    await sleep(80)
  }

  await js("document.querySelector('.sidebar .new-sheet').click()")
  await waitFor('kind choices', "!!document.querySelector('.kind-choice.kind-doc:not(:disabled)')")
  await js("document.querySelector('.kind-choice.kind-doc').click()")
  await waitFor('doc editor', "!!document.querySelector('.doc-body[contenteditable=\"true\"]')")
  await js("document.querySelector('.doc-body').focus()")
  await waitFor('doc focus', "document.activeElement === document.querySelector('.doc-body')")
  const id = await js("window.pearoffice.call('sheet:list', {}).then((l) => l.find((x) => x.kind === 'doc').sheetId)")

  // Alt+Enter, then Ctrl+Enter (Word's key).
  await type('One')
  await keyWith('Enter', ['alt'])
  await type('Two')
  await sendMod('Enter', ['control'])
  await type('Three')
  await waitFor('two breaks', `${blocks} === 'paragraph:One|pageBreak|paragraph:Two|pageBreak|paragraph:Three'`, 5000)
    .catch(async (err) => { throw new Error(err.message + ': ' + await js(blocks)) })
  await waitFor('version 6', `window.pearoffice.call('doc:state', { sheetId: ${JSON.stringify(id)}, withState: false }).then((r) => r.version === 6)`)
  result.keys = true
  step('Alt+Enter and Ctrl+Enter')

  // Backspace at the start of Three takes out the break before it.
  await caretAt('Three')
  await key('Backspace')
  await waitFor('break removed', `${blocks} === 'paragraph:One|pageBreak|paragraph:Two|paragraph:Three'`, 5000)
  // The toolbar's Page break at the end of Three, then the @ menu's.
  await caretAt('Three', true)
  await js("document.querySelector('.doc-tools .page-break-button').click()")
  await waitFor('toolbar break', `${blocks} === 'paragraph:One|pageBreak|paragraph:Two|paragraph:Three|pageBreak|paragraph:'`, 5000)
  await type('Four @page')
  await waitFor('at menu', "[...document.querySelectorAll('.at-menu .at-item')].some((x) => x.textContent === 'Page break')")
  await js("[...document.querySelectorAll('.at-menu .at-item')].find((x) => x.textContent === 'Page break').click()")
  await waitFor('@ menu break', `${blocks} === 'paragraph:One|pageBreak|paragraph:Two|paragraph:Three|pageBreak|paragraph:Four |pageBreak|paragraph:'`, 5000)
    .catch(async (err) => { throw new Error(err.message + ': ' + await js(blocks)) })
  result.insert = true
  step('Backspace, toolbar and @ menu')

  // The user's case: text, then a picture too tall for what is left of
  // page 1, a heading and text, a manual break and the last line.
  await js(`(() => {
    const ed = document.querySelector('.doc-body').editor
    const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const content = [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Garden plan' }] }]
    for (let i = 1; i <= 24; i++) content.push(p('Line ' + i + ' of the address and the notes before the photo.'))
    content.push({ type: 'paragraph' })
    ed.commands.setContent(content)
    ed.commands.focus('end')
  })()`)
  await js(`(async () => {
    const c = document.createElement('canvas')
    c.width = 1200; c.height = 900
    const g = c.getContext('2d')
    g.fillStyle = '#3b6e22'; g.fillRect(0, 0, 1200, 900)
    g.fillStyle = '#ffffff'; g.fillRect(100, 100, 300, 200)
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'))
    const dt = new DataTransfer()
    dt.items.add(new File([blob], 'photo.png', { type: 'image/png' }))
    const input = document.querySelector('.doc-tools .picture-input')
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await waitFor('picture', "(() => { const i = document.querySelector('.doc-body .doc-picture-frame img'); return !!i && !i.hidden && i.complete && i.naturalWidth > 0 })()")
  await js(`(() => {
    const ed = document.querySelector('.doc-body').editor
    const end = ed.state.doc.content.size
    ed.commands.insertContentAt(end, [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Beds' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Tomatoes by the fence.' }] },
      { type: 'pageBreak' },
      { type: 'paragraph', content: [{ type: 'text', text: 'Last page.' }] }
    ])
  })()`)
  const lines = "[...document.querySelectorAll('.doc-body .doc-page-line')].map((x) => x.dataset.page + ':' + (x.nextElementSibling ? x.nextElementSibling.tagName + (x.nextElementSibling.classList.contains('doc-picture-view') || x.nextElementSibling.querySelector('img') ? '-img' : '') : '')).join('|')"
  await more('Show page breaks')
  await waitFor('page lines', "document.querySelectorAll('.doc-body .doc-page-line').length === 2", 10000)
    .catch(async (err) => { throw new Error(err.message + ': ' + await js(lines)) })
  const shown = await js(lines)
  // Page 2 starts with the picture, page 3 after the manual break.
  const picFirst = await js("(() => { const l = document.querySelector('.doc-body .doc-page-line[data-page=\"2\"]'); const n = l && l.nextElementSibling; return !!n && !!n.querySelector('img') })()")
  const lastFirst = await js("(() => { const l = document.querySelector('.doc-body .doc-page-line[data-page=\"3\"]'); const n = l && l.nextElementSibling; return !!n && n.textContent === 'Last page.' })()")
  if (!picFirst || !lastFirst) throw new Error('page lines: ' + shown)
  await sleep(600) // the editor sends its edits a moment later

  // The exported PDF has as many pages, on Letter and on A4.
  const pdfCheck = async (size) => {
    const file = path.join(dataDir, 'Untitled document.pdf')
    fs.rmSync(file, { force: true })
    await more('Standard')
    await waitFile(file)
    const info = pdfPages(file)
    const lineCount = await js("document.querySelectorAll('.doc-body .doc-page-line').length")
    return { ...info, lines: lineCount, want: size }
  }
  await more('Letter')
  await sleep(1200) // the layout again for the new page
  const letter = await pdfCheck('612x792')
  await more('A4')
  await sleep(1200)
  const a4 = await pdfCheck('595x842')
  result.pdf = { letter, a4 }
  for (const r of [letter, a4]) {
    const near = (a, b) => a.split('x').every((n, i) => Math.abs(Number(n) - Number(b.split('x')[i])) <= 2)
    if (r.size && !near(r.size, r.want)) throw new Error('PDF page size: ' + JSON.stringify(result.pdf))
    if (r.pages !== r.lines + 1) throw new Error('PDF pages do not match the page lines: ' + JSON.stringify(result.pdf))
  }
  step('Show page breaks matches the PDF')

  // Formatting marks: from the menu, a line break, then Ctrl+Shift+8 off and on.
  const textblocks = "(() => { let n = 0; document.querySelector('.doc-body').editor.state.doc.descendants((x) => { if (x.isTextblock) n++ }); return n })()"
  await more('Show formatting marks')
  await waitFor('pilcrows', `document.querySelectorAll('.doc-body .fm-para').length === ${textblocks}`, 5000)
  await caretAt('Last page.', true)
  await keyWith('Enter', ['shift'])
  await type('After a line break')
  await waitFor('line break mark', "document.querySelectorAll('.doc-body .fm-break').length === 1", 5000)
  await shot('PEAROFFICE_SMOKE_DOC_LAYOUT_SHOT', 300)
  await sendMod('8', ['control', 'shift'])
  await waitFor('marks off', "document.querySelectorAll('.doc-body .fm').length === 0", 5000)
  await sendMod('8', ['control', 'shift'])
  await waitFor('marks on', `document.querySelectorAll('.doc-body .fm-para').length === ${textblocks}`, 5000)
  result.marks = true
  step('formatting marks and Ctrl+Shift+8')

  // Nothing of either view in a copy, a Markdown export or the printed page.
  const copied = await js(`(() => {
    const ed = document.querySelector('.doc-body').editor
    ed.commands.selectAll()
    const dt = new DataTransfer()
    document.querySelector('.doc-body').dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
    ed.commands.setTextSelection(1)
    return dt.getData('text/html') + '\\n' + dt.getData('text/plain')
  })()`)
  await more('Markdown (.md)')
  const md = (await waitFile(path.join(downloads, 'Untitled document.md'))).toString('utf8')
  await sendMod('P', ['control'])
  const printed = (await waitFile(path.join(dataDir, 'printed.html'))).toString('utf8')
  const leaks = (s) => /[¶↵]|doc-page-line|Page 2|fm-para/.test(s)
  result.clean = copied.includes('Last page.') && md.includes('Last page.') && printed.includes('Last page.') && !leaks(copied) && !leaks(md) && !leaks(printed) && printed.includes('@page{size:A4')
  if (!result.clean) throw new Error('marks leaked: ' + JSON.stringify({ copied: leaks(copied), md: leaks(md), printed: leaks(printed) }))
  step('marks left out of copies and exports')

  // Both views are this device's: they stay on for the next document.
  await more('Hide page breaks')
  await waitFor('lines gone', "document.querySelectorAll('.doc-body .doc-page-line').length === 0", 5000)
  await more('Hide formatting marks')
  await waitFor('marks gone', "document.querySelectorAll('.doc-body .fm').length === 0", 5000)
  step('views off')

  // Columns (proposals/2026-12-08-document-columns.md): two paragraphs set
  // in two columns from the toolbar, then three with a line, version 8, the
  // PDF's text side by side, One taking them out and undo bringing them back.
  const words = (w) => Array.from({ length: 40 }, (_, i) => w + i).join(' ')
  await js(`(() => {
    const ed = document.querySelector('.doc-body').editor
    const end = ed.state.doc.content.size
    ed.chain().insertContentAt(end, [{ type: 'paragraph', content: [{ type: 'text', text: ${JSON.stringify(words('alpha'))} }] }, { type: 'paragraph', content: [{ type: 'text', text: ${JSON.stringify(words('beta'))} }] }]).run()
    let from = null
    let to = null
    ed.state.doc.forEach((n, off) => { if (n.textContent.startsWith('alpha0')) from = off + 1; if (n.textContent.startsWith('beta0')) to = off + n.nodeSize - 1 })
    ed.chain().focus().setTextSelection({ from, to }).run()
  })()`)
  const pickColumns = async (label) => {
    await js("document.querySelector('.doc-toolbar .columns-button, .columns-button').click()")
    await waitFor('columns menu', "!!document.querySelector('.columns-menu')")
    await js(`[...document.querySelectorAll('.columns-menu li')].find((l) => l.textContent.trim() === ${JSON.stringify(label)}).click()`)
    await waitFor('columns menu closed', "!document.querySelector('.columns-menu')")
  }
  const colsBlock = "(() => { let c = null; document.querySelector('.doc-body').editor.state.doc.forEach((n) => { if (n.type.name === 'columns') c = n.attrs.count + (n.attrs.line ? 'L' : '') + ':' + n.childCount }); return c })()"
  await pickColumns('Two columns')
  await waitFor('two columns', colsBlock + " === '2:2'", 5000).catch(async (err) => { throw new Error(err.message + ': ' + await js(blocks)) })
  await waitFor('version 8', `window.pearoffice.call('doc:state', { sheetId: ${JSON.stringify(id)}, withState: false }).then((r) => r.version === 8)`)
  await pickColumns('Three columns')
  await waitFor('three columns', colsBlock + " === '3:2'", 5000)
  await pickColumns('Line between')
  await waitFor('line between', colsBlock + " === '3L:2'", 5000)
  const drawn = await js("getComputedStyle(document.querySelector('.doc-body .doc-columns')).columnCount")
  if (process.env.PEAROFFICE_SMOKE_DOC_COLUMNS_SHOT) { await js("document.querySelector('.doc-body .doc-columns').scrollIntoView({ block: 'center' })"); await sleep(300); await shot('PEAROFFICE_SMOKE_DOC_COLUMNS_SHOT') }
  // A phone-sized window shows one column with a label; the file keeps three.
  let phone = null
  if (t.win) {
    wc.enableDeviceEmulation({ screenPosition: 'mobile', screenSize: { width: 480, height: 800 }, viewSize: { width: 480, height: 800 }, viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 1, scale: 1 })
    await waitFor('phone width', 'window.innerWidth <= 600', 3000).catch(() => {})
    phone = await js("(() => { const el = document.querySelector('.doc-body .doc-columns'); return getComputedStyle(el).columnCount + '|' + getComputedStyle(el, '::before').content + '|' + window.innerWidth })()")
    wc.disableDeviceEmulation()
    await waitFor('desktop width', 'window.innerWidth > 600', 3000).catch(() => {})
  }
  await pickColumns('Two columns')
  await sleep(600)
  const pdf = path.join(dataDir, 'Untitled document.pdf')
  fs.rmSync(pdf, { force: true })
  await more('Standard')
  await waitFile(pdf)
  let sideBySide = null
  try {
    const text = execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8' })
    sideBySide = text.split('\n').some((l) => /alpha\d+\s{3,}\S*(alpha|beta)\d+/.test(l))
  } catch {}
  await pickColumns('One column')
  await waitFor('columns gone', colsBlock + ' === null', 5000)
  await sendMod('Z', ['control'])
  await waitFor('undo brings them back', colsBlock + " === '2L:2'", 5000)
  result.columns = { drawn, sideBySide, phone }
  if (drawn !== '3' || sideBySide === false || (phone !== null && !/^1\|.*3.* columns/.test(phone))) throw new Error('columns: ' + JSON.stringify(result.columns))
  step('columns')
  await sleep(800) // the editor sends the undo a moment later
  return true
}
