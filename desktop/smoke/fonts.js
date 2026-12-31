// Smoke test part "fonts": a person's own fonts
// (proposals/2026-12-22-custom-fonts.md). In a document: add a regular and a
// bold from the font menu's panel, use the font, see it drawn and find it in
// the PDF (pdffonts), a font close to 5 MB included; a file that is not a
// font refused; removed again. In a deck and a sheet: picked from Your fonts,
// drawn and in the PDF.
// PEAROFFICE_SMOKE_FONTS_SHOT=<png> saves the document with the panel open.

const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const fixture = (name) => fs.readFileSync(path.join(process.env.PEAROFFICE_SMOKE_ROOT, 'test', 'fixtures', name))

module.exports = async function fontsPart (t) {
  const { js, step, waitFor, type, more, waitFile, dataDir, result, sleep, shot } = t
  const pdfFonts = (file) => {
    try { return execFileSync('pdffonts', [file], { encoding: 'utf8' }) } catch { return fs.readFileSync(file).toString('latin1') }
  }
  const newFile = async (kind) => {
    await js("document.querySelector('.sidebar .new-sheet').click()")
    await waitFor('kind choices', `!!document.querySelector('.kind-choice.kind-${kind}:not(:disabled)')`)
    await js(`document.querySelector('.kind-choice.kind-${kind}').click()`)
  }
  const select = "[...document.querySelectorAll(\"select[aria-label='Font']\")].find((x) => x.offsetParent)"
  // Pick the menu's line with this text.
  const pick = (label) => js(`(() => {
    const el = ${select}
    const o = [...el.options].find((x) => x.textContent === ${JSON.stringify(label)})
    if (!o) throw new Error('no ' + ${JSON.stringify(label)} + ' in ' + [...el.options].map((x) => x.textContent).join())
    el.value = o.value
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  const add = (files) => js(`(() => {
    const dt = new DataTransfer()
    for (const [name, b64] of ${JSON.stringify(files.map(([name, b]) => [name, b.toString('base64')]))}) dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name))
    const input = document.querySelector('.font-panel .font-input')
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  const faces = "[...document.fonts].filter((f) => f.family.replace(/\"/g, '').startsWith('po-') && f.status === 'loaded').map((f) => f.weight).sort().join()"
  const pdf = async (name, menu) => {
    const file = path.join(dataDir, name)
    fs.rmSync(file, { force: true })
    await more(menu)
    await waitFile(file)
    return pdfFonts(file)
  }

  await newFile('doc')
  await waitFor('doc editor', "!!document.querySelector('.doc-body[contenteditable=\"true\"]')")
  await js("document.querySelector('.doc-body').focus()")
  await type('Plain ')
  await pick('Add or remove fonts...')
  await waitFor('font panel', "!!document.querySelector('.font-panel')")
  await add([['notes.ttf', Buffer.from('not a font')]])
  await waitFor('refused', "/not a .ttf/.test(document.querySelector('.popup-text')?.textContent || '')")
  await js("document.querySelector('.popup button.primary').click()")
  // Trailing bytes are allowed: a font of nearly 5 MB.
  const big = Buffer.concat([fixture('Caladea-Regular.ttf'), Buffer.alloc(4900000, 7)])
  await add([['Caladea-Regular.ttf', big], ['Caladea-Bold.ttf', fixture('Caladea-Bold.ttf')]])
  await waitFor('font listed', "[...document.querySelectorAll('.font-panel .font-name')].map((x) => x.textContent).join() === 'Caladea' && !document.querySelector('.popup')", 15000)
  await waitFor('both loaded', faces + " === '400,700'", 15000)
  await sleep(300)
  await shot('PEAROFFICE_SMOKE_FONTS_SHOT')
  await js("document.querySelector('.font-panel .close').click()")
  await pick('Caladea')
  await type('serif words')
  await waitFor('drawn with it', "[...document.querySelectorAll('.doc-body span')].some((s) => s.textContent === 'serif words' && /^\"?po-[0-9a-f]{16}/.test(getComputedStyle(s).fontFamily))")
  await js("(() => { const ed = document.querySelector('.doc-body').editor; ed.commands.insertContent(' and bold'); const end = ed.state.doc.content.size; ed.commands.setTextSelection({ from: end - 5, to: end - 1 }); ed.commands.setFontFamily(ed.getJSON().content[0].content[1].marks[0].attrs.fontFamily); ed.commands.toggleBold() })()")
  await sleep(700)
  const docPdf = await pdf('Untitled document.pdf', 'Standard')
  if (!/Caladea(-Regular)?\b/.test(docPdf) || !/Caladea-Bold/.test(docPdf)) throw new Error('PDF fonts: ' + docPdf.slice(0, 600))
  result.doc = true
  step('a document: added, drawn and in the PDF')

  await newFile('slides')
  await waitFor('deck', "!!document.querySelector('.slides-tools')")
  await waitFor('title box', "!!document.querySelector('.slide-el[data-role=\"title\"]')")
  await js("(() => { const el = document.querySelector('.stage .slide-el[data-role=\"title\"]') || document.querySelector('.slides-main .slide-el[data-role=\"title\"]'); const r = el.getBoundingClientRect(); window.__at = [r.x + r.width / 2, r.y + r.height / 2] })()")
  const [x, y] = await js('window.__at')
  for (const clickCount of [1, 2]) {
    t.wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount })
    t.wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount })
    await sleep(60)
  }
  await waitFor('text tools', `(() => { const s = ${select}; return !!s && !s.disabled })()`)
  await pick('Caladea')
  await waitFor('font in the deck', `[...(${select}).querySelectorAll('optgroup')].some((g) => g.label === 'In this file')`)
  await sleep(200)
  await type('My talk')
  await waitFor('slide text', "[...document.querySelectorAll('.slide-el span')].some((s) => /My talk/.test(s.textContent) && /^\"?po-/.test(getComputedStyle(s).fontFamily))")
  await sleep(700)
  const deckPdf = await pdf('Untitled slides.pdf', 'Standard')
  if (!/Caladea/.test(deckPdf)) throw new Error('slides PDF fonts: ' + deckPdf.slice(0, 600))
  result.slides = true
  step('a deck: from Your fonts, drawn and in the PDF')

  await newFile('sheet')
  await waitFor('grid', "!!document.querySelector('.grid') && !!document.querySelector(\"select[aria-label='Number format']\")")
  const id = await js("window.pearoffice.call('sheet:list', {}).then((l) => l.find((x) => x.kind === 'sheet').sheetId)")
  await js(`window.pearoffice.call('sheet:setCell', { sheetId: ${JSON.stringify(id)}, row: 1, col: 1, input: 'Total' })`)
  await waitFor('cell', "[...document.querySelectorAll('.cell')].some((c) => c.textContent === 'Total')")
  await pick('Caladea')
  await waitFor('cell font', "[...document.querySelectorAll('.cell-text')].some((c) => c.textContent === 'Total' && /^\"?po-/.test(getComputedStyle(c).fontFamily))")
  await sleep(300)
  const sheetPdf = await pdf('Untitled sheet.pdf', 'PDF, this tab')
  if (!/Caladea/.test(sheetPdf)) throw new Error('sheet PDF fonts: ' + sheetPdf.slice(0, 600))
  result.sheet = true
  step('a sheet: from Your fonts, drawn and in the PDF')

  await pick('Add or remove fonts...')
  await waitFor('panel', "!!document.querySelector('.font-panel')")
  await js("document.querySelector('.font-panel button[aria-label=\"Remove Caladea from this file\"]').click()")
  await waitFor('back to Sans', "[...document.querySelectorAll('.font-panel h3')].map((h) => h.textContent).join() === 'Your fonts on this device' && document.fonts.size >= 0")
  result.removed = true
  step('removed from the sheet, still on the device')
  return result.doc && result.slides && result.sheet && result.removed
}
