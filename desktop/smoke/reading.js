// Smoke test part "reading" (DESIGN-RULES.md): every panel and question takes
// the focus, keeps Tab inside, closes with Esc and gives the focus back; an
// error over an open panel closes by itself and leaves the panel; moving in a
// sheet is read aloud and Chromium's accessibility tree has the cells with
// their row and column; text has enough contrast and none is under 12 px,
// light and dark.
// PEAROFFICE_SMOKE_READING_SHOTS=<folder> saves some of the pop-ups.

const fs = require('node:fs')
const path = require('node:path')

// Visible text with a contrast under 4.5 or smaller than 12 px.
const UNREADABLE = `(() => {
  const rgb = (c) => { const m = /rgba?\\(([^)]+)\\)/.exec(c); if (m) { const v = m[1].split(/[ ,/]+/).map(Number); return [v[0], v[1], v[2], v[3] === undefined ? 1 : v[3]] } const k = /color\\(srgb ([^)]+)\\)/.exec(c); if (!k) return [0, 0, 0, 0]; const v = k[1].split(/[ /]+/).map(Number); return [v[0] * 255, v[1] * 255, v[2] * 255, v[3] === undefined ? 1 : v[3]] }
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1)
  const light = (c) => { const v = c.slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] }
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const behind = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] === 1) break } return layers.reverse().reduce((b, l) => over(l, b), [255, 255, 255, 1]) }
  const out = []
  const top = [...document.querySelectorAll('.popup-backdrop, .panel-backdrop')].pop() || document.body
  for (const el of top.querySelectorAll('*')) {
    if (el.closest('.slide-stage, .thumb-frame, svg, :disabled, [aria-hidden="true"]') || !el.getClientRects().length) continue
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
    const s = getComputedStyle(el)
    let dim = 1; for (let e = el; e; e = e.parentElement) dim *= Number(getComputedStyle(e).opacity)
    const bg = behind(el); const fg = rgb(s.color); fg[3] *= dim
    const r = ratio(over(fg, bg), bg)
    if (r < 4.5) out.push(el.className + ' ' + r.toFixed(2) + ' ' + el.textContent.trim().slice(0, 30))
    if (parseFloat(s.fontSize) < 12) out.push(el.className + ' ' + s.fontSize + ' ' + el.textContent.trim().slice(0, 30))
  }
  return [...new Set(out)]
})()`

module.exports = async function reading (t) {
  const { js, wc, step, waitFor, type, key, more, newSheet, sleep, result } = t
  const ask = (method, args = {}) => js('window.pearoffice.call(' + JSON.stringify(method) + ', ' + JSON.stringify(args) + ')')
  const snap = async (name) => {
    if (!process.env.PEAROFFICE_SMOKE_READING_SHOTS) return
    await sleep(300)
    fs.writeFileSync(path.join(process.env.PEAROFFICE_SMOKE_READING_SHOTS, name + '.png'), (await wc.capturePage()).toPNG())
  }
  const unreadable = []
  const read = async (where) => {
    for (const theme of ['dark', 'light']) {
      await js(`document.documentElement.dataset.theme = '${theme}'`)
      await sleep(250)
      for (const x of await js(UNREADABLE)) unreadable.push(where + ' ' + theme + ': ' + x)
    }
  }
  const tab = async (back) => {
    const modifiers = back ? ['shift'] : []
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab', modifiers })
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab', modifiers })
    await sleep(40)
  }
  const press = (sel, text = '') => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)})); b.focus(); window.__before = document.activeElement; b.click() })()`)
  const count = "document.querySelectorAll('.panel-backdrop, .popup-backdrop').length"

  // What `open` puts on top: focus in it, Tab on its last button and Shift+Tab
  // on its first stay in it, Esc
  // closes it alone and the focus is back.
  const closes = async (name, open, { sel = '.panel', back = 'document.activeElement === window.__before' } = {}) => {
    const n = await js(count)
    await open()
    const box = `[...document.querySelectorAll(${JSON.stringify(sel)})].pop()`
    await waitFor(name + ' has the focus', `${count} === ${n + 1} && !!${box} && ${box}.contains(document.activeElement)`, 8000)
    await read(name)
    await snap(name.replace(/\W+/g, '-'))
    for (const back of [false, true]) {
      await js(`(() => { const all = [...${box}.querySelectorAll('button, input, select, textarea, a[href]')].filter((x) => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length); all[${back} ? 0 : all.length - 1].focus() })()`)
      await tab(back)
      if (!await js(`${box}.contains(document.activeElement)`)) throw new Error('Tab left ' + name + ': ' + await js('document.activeElement.outerHTML.slice(0, 200)'))
    }
    await key('Escape')
    await waitFor(name + ' closed with Esc', `${count} === ${n}`, 5000)
    await waitFor(name + ' gave the focus back', back, 3000).catch(async (err) => { throw new Error(err.message + ', it is on ' + await js('document.activeElement.outerHTML.slice(0, 200)')) })
  }

  await ask('app:setName', { name: 'Nick' })
  await ask('sheet:create', { title: 'Budget' })
  await waitFor('a file', "!!document.querySelector('.file-card')")
  await read('the start screen')
  await closes('New', () => press('.new-sheet'))
  await closes('Join a file', () => press('.join-sheet', 'Join'))
  await closes('About', () => press('.about-button'))
  await closes('Settings', () => press('.me-row'))
  await press('.me-row')
  await waitFor('settings', "!!document.querySelector('.settings-devices')")
  await js("document.querySelector('.settings-devices').click()")
  await waitFor('devices', "document.querySelector('.panel').contains(document.activeElement) && !!document.querySelector('.linked-devices [aria-label^=\"Rename\"]')")
  // Esc in a name being changed only stops that.
  await js("document.querySelector('.linked-devices [aria-label^=\"Rename\"]').click()")
  await waitFor('renaming', "document.activeElement === document.querySelector('.linked-devices input')")
  await key('Escape')
  await waitFor('not renaming', "!document.querySelector('.linked-devices input') && !!document.querySelector('.linked-devices')")
  await key('Escape')
  await waitFor('devices closed', `${count} === 0`)
  await closes('Delete', async () => { await press('.card-more'); await waitFor('card menu', "!!document.querySelector('.card-menu li.danger')"); await js("[...document.querySelectorAll('.card-menu li')].find((l) => l.textContent === 'Delete for everyone').click()") }, { sel: '.popup' })
  await closes('Tags', async () => { await press('.card-more'); await t.menuPick('Tags...') })
  step('panels on the start screen')

  // A sheet: the texts read aloud.
  await newSheet()
  const spoken = "document.querySelector('.read-aloud').textContent"
  const hears = (text) => waitFor('"' + text + '" read aloud', `${spoken} === ${JSON.stringify(text)}`, 4000).catch(async () => { throw new Error('expected "' + text + '" read aloud, got "' + await js(spoken) + '"') })
  if (await js(spoken)) throw new Error('something was read before moving')
  await type('120')
  await key('Return')
  await hears('A2, empty')
  await type('=A1*2')
  await key('Return')
  await hears('A3, empty')
  await waitFor('the result', "document.querySelector('.cell[data-r=\"2\"][data-c=\"1\"]').textContent === '240'")
  await key('Up')
  await hears('A2, 240, formula')
  await key('Up')
  await hears('A1, 120')
  const { sheetId } = (await ask('file:list')).find((x) => x.title !== 'Budget')
  await ask('sheet:addComment', { sheetId, tabId: (await ask('sheet:view', { sheetId })).tabId, row: 1, col: 1, text: 'Is this right?' })
  await waitFor('the comment mark', "!!document.querySelector('.comment-mark')")
  await key('Down')
  await key('Up')
  await hears('A1, 120, has a comment')
  await key('Right')
  await key('Down')
  for (const k of ['Right', 'Right', 'Down', 'Down', 'Down']) await t.sendMod(k, ['shift'])
  await hears('B2 to D5 selected')
  await key('Left')
  wc.debugger.attach('1.3')
  const tree = (await wc.debugger.sendCommand('Accessibility.getFullAXTree')).nodes
  const at = (await wc.debugger.sendCommand('Runtime.evaluate', { expression: "(() => { const c = document.querySelector('.cell[data-r=\"2\"][data-c=\"1\"]'); return [c.closest('[role=row]').ariaRowIndex, c.ariaColIndex, c.closest('[role=grid]').ariaRowCount >= 100].join() })()" })).result.value
  wc.debugger.detach()
  const of = new Map(tree.map((n) => [n.nodeId, n]))
  const cell = tree.find((n) => !n.ignored && n.role && n.role.value === 'gridcell' && n.name && n.name.value === '240')
  let up = cell && of.get(cell.parentId)
  while (up && (up.ignored || up.role.value === 'generic')) up = of.get(up.parentId)
  result.tree = [cell && cell.role.value, up && up.role.value, at].join()
  if (result.tree !== 'gridcell,row,2,1,true') throw new Error('accessibility tree: ' + result.tree)
  step('read aloud')

  // The sheet's panels. The grid had the focus before the menu, so it has it again.
  const grid = { back: "document.activeElement === document.querySelector('.grid .body')" }
  await js("document.querySelector('.grid .body').focus()")
  const fromMenu = (label) => async () => { await js("document.querySelector('.grid .body').focus()"); await more(label) }
  await read('a sheet')
  for (const label of ['Sort...', 'Validation...', 'Conditional formatting...', 'Named ranges...', 'Comments (1 open)', 'Tags...', 'Move to folder...']) await closes(label, fromMenu(label), grid)
  await closes('Tidy up', fromMenu('Tidy up this sheet...'), { sel: '.popup', ...grid })
  await closes('Share', () => press('.toolbar .share'))
  await closes('Insert function', () => press('.tools .insert-function'), { back: 'true' })
  step('panels of a sheet')

  // A failing name: the pop-up is over the panel and closes alone.
  await more('Named ranges...')
  await waitFor('names', "!!document.querySelector('.names-panel')")
  await js("[...document.querySelectorAll('.names-panel button')].find((b) => b.textContent.trim().startsWith('Name a range')).click()")
  await waitFor('name field', "!!document.querySelector('.names-panel input[aria-label=\"Name\"]')")
  await js("document.querySelector('.names-panel input[aria-label=\"Name\"]').focus()")
  await type('A1')
  await closes('an error', () => key('Return'), { sel: '.popup', back: "document.activeElement === document.querySelector('.names-panel input[aria-label=\"Name\"]')" })
  result.error = true
  await key('Escape')
  await waitFor('names closed', `${count} === 0`)
  step('an error over a panel')

  // Back in a document the cursor is where it was, also after a panel with a text field.
  await js("document.querySelector('.sidebar .new-sheet').click()")
  await waitFor('New', "[...document.querySelectorAll('button')].some((b) => /^Document/.test(b.textContent.trim()))")
  await js("[...document.querySelectorAll('button')].find((b) => /^Document/.test(b.textContent.trim())).click()")
  const doc = "document.querySelector('.doc-body')"
  await waitFor('a document', `!!${doc} && !!${doc}.editor`)
  await js(`${doc}.editor.view.focus()`)
  await type('abcd')
  await waitFor('typed', `${doc}.textContent === 'abcd'`)
  await key('Left'); await key('Left')
  await more('Tags...')
  await waitFor('tags', "!!document.querySelector('.panel-backdrop input')")
  await js("document.querySelector('.panel-backdrop input').focus()")
  await key('Escape')
  await waitFor('tags closed', `${count} === 0`)
  await type('X')
  await waitFor('typed where the cursor was', `${doc}.textContent === 'abXcd'`, 4000).catch(async () => { throw new Error('the cursor moved: ' + await js(`${doc}.textContent`)) })
  step('the cursor stays in a document')

  // A narrow window is laid out as on a phone: the side menu is not read while it is out of sight,
  // and what opened from it gives the focus to the button that opens the menu.
  const [w0, h0] = t.win.getContentSize()
  t.win.setContentSize(700, h0)
  wc.debugger.attach('1.3')
  const about = async () => (await wc.debugger.sendCommand('Accessibility.getFullAXTree')).nodes.some((n) => !n.ignored && n.name && n.name.value === 'About PearOffice')
  const reads = async (want) => { for (let i = 0; i < 40; i++) { if (await about() === want) return; await t.sleep(100) } throw new Error('side menu read: ' + !want) }
  await waitFor('narrow', "getComputedStyle(document.querySelector('.nav-toggle')).display !== 'none'")
  await reads(false)
  await js("document.querySelector('.nav-toggle').click()")
  await reads(true)
  await js("document.querySelector('.sidebar .new-sheet').focus(); document.querySelector('.sidebar .new-sheet').click()")
  await waitFor('New from the menu', `${count} === 1`)
  await reads(false)
  wc.debugger.detach()
  await key('Escape')
  await waitFor('focus on the menu button', `${count} === 0 && document.activeElement.className === 'nav-toggle'`, 4000)
  t.win.setContentSize(w0, h0)
  step('the side menu of a narrow window')

  result.unreadable = unreadable
  if (unreadable.length) throw new Error('hard to read: ' + unreadable.slice(0, 8).join(' | '))
  return result.error
}
