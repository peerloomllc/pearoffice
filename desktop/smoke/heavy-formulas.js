// Smoke test part "heavy-formulas": a formula that needs too many steps shows
// #LIMIT! and says why (src/sheet/formula/limits.js), and a file whose
// formulas keep the engine busy is closed again, with a card in the main
// window (desktop/engine.js, src/ui/StuckFile.jsx). The engine is ended after
// 5 s without an answer here (desktop/smoke/launch.js), 60 s for people.
// PEAROFFICE_SMOKE_HEAVY_SHOTS=<folder> saves the cell and the card.

const fs = require('node:fs')
const path = require('node:path')

module.exports = async function heavyFormulas (t) {
  const { js, wc, step, waitFor, type, key, newSheet, sleep, result, dataDir } = t
  const ask = (method, args = {}) => js('window.pearoffice.call(' + JSON.stringify(method) + ', ' + JSON.stringify(args) + ')')
  const shot = async (name) => {
    if (!process.env.PEAROFFICE_SMOKE_HEAVY_SHOTS) return
    await sleep(400)
    fs.writeFileSync(path.join(process.env.PEAROFFICE_SMOKE_HEAVY_SHOTS, name + '.png'), (await wc.capturePage()).toPNG())
  }
  const cell = (r, c) => `(([...document.querySelectorAll('.grid .cell[data-r="${r}"][data-c="${c}"]')][0] || {}).textContent || '')`
  const note = "(document.querySelector('.spill-note') || {}).textContent || ''"
  const side = (title) => js(`[...document.querySelectorAll('.sheet-link')].find((b) => b.textContent.includes(${JSON.stringify(title)})).click()`)
  const card = "document.querySelector('.popup.stuck-file')"

  // The cell, and one that uses it.
  await newSheet()
  const at = (ref) => waitFor('the cell ' + ref, `document.querySelector('.formula-bar .address').textContent === '${ref}'`)
  await type('=SUM(SEQUENCE(9000,9000))')
  await key('Return')
  await at('A2')
  await type('=A1+1')
  await key('Return')
  await at('A3')
  await type('5')
  await key('Return')
  await at('A4')
  await waitFor('stopped', `${cell(1, 1)} === '#LIMIT!' && ${cell(2, 1)} === '#LIMIT!' && ${cell(3, 1)} === '5'`)
  await key('Up')
  await key('Up')
  await waitFor('the second note', `(${note}).startsWith('This formula uses A1')`)
  result.uses = await js(note)
  await key('Up')
  await waitFor('the first note', `(${note}).startsWith('This formula needs too many steps')`)
  result.why = await js(note)
  await shot('cell')
  step('a stopped formula')

  // A file the engine does not get done with.
  const cells = []
  for (let r = 1; r <= 20; r++) cells.push([r, 1, `=SUM(YEARFRAC(${r},SEQUENCE(600000),1))`])
  const { sheetId } = await ask('sheet:import', { title: 'Budget', tabs: [{ name: 'Sheet1', cells, widths: {} }] })
  await waitFor('listed', "[...document.querySelectorAll('.sheet-link')].some((b) => b.textContent.includes('Budget'))")
  await side('Budget')
  await waitFor('the card', `!!${card} && !document.querySelector('.engine-stopped')`, 30000)
  result.card = await js(`${card}.querySelector('h2').textContent`)
  result.home = await js("!document.querySelector('.grid') && !document.querySelector('.file-tabs') && !document.querySelector('.popup:not(.stuck-file)')")
  result.kept = JSON.parse(fs.readFileSync(path.join(dataDir, 'stuck.json'), 'utf8')).sheetId === sheetId
  await shot('card')
  step('the file list and the card')

  // Read again, it still says so; Open again tries once more; Esc closes it.
  await js('window.__old = true'); wc.reload()
  await waitFor('the card after a reload', `!window.__old && !!${card}`)
  await js(`[...${card}.querySelectorAll('button')].find((b) => b.textContent === 'Open again').click()`)
  await waitFor('opening', `!${card}`)
  await waitFor('the card again', `!!${card} && !document.querySelector('.engine-stopped')`, 30000)
  await key('Escape')
  await waitFor('closed', `!${card}`)
  await sleep(300)
  result.forgotten = !fs.existsSync(path.join(dataDir, 'stuck.json'))
  step('open again')

  // In a window of its own: that closes, the main window has the card.
  await ask('app:openWindow', { sheetId })
  await waitFor('the card for the window', `!!${card} && !document.querySelector('.engine-stopped')`, 30000)
  result.windows = (await ask('app:windows')).ids.length
  await js(`[...${card}.querySelectorAll('button')].find((b) => b.textContent === 'Close').click()`)
  await waitFor('closed', `!${card}`)
  step('its own window')

  // The other file works as before.
  const other = (await ask('sheet:list')).find((f) => f.sheetId !== sheetId)
  await side('Untitled sheet')
  await waitFor('the other file', `${cell(3, 1)} === '5'`)
  await js("document.querySelector('.grid .body').focus()")
  await type('7')
  await key('Return')
  await waitFor('typed', `${cell(1, 1)} === '7' && ${cell(2, 1)} === '8'`)
  result.saved = (await ask('sheet:view', { sheetId: other.sheetId })).cells.find((c) => c.row === 1 && c.col === 1).input
  step('the other file')

  return result.why === 'This formula needs too many steps, so PearOffice stopped it. Use a smaller range or split the formula up.' &&
    result.uses === 'This formula uses A1, which PearOffice stopped. Select that cell to see why.' &&
    result.card === 'PearOffice could not finish opening "Budget".' && result.home && result.kept && result.forgotten && result.windows === 0 && result.saved === '7'
}
