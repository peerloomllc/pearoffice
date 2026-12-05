// Smoke test part "doc-history": version history in a document
// (proposals/2026-10-26-version-history.md). Type, pause, type again; the
// panel lists two versions, the newest marks what it added, the older one
// shows the text as it was; Copy; Restore brings the older one back, with a
// comment made after it still on its words. Then a
// sheet (an old version as a grid, changed cells marked, Restore) and a deck
// (a new slide marked, Restore).
// A version ends after 1.5 s here (window.__historyPauseMs), not 5 minutes.
// PEAROFFICE_SMOKE_HISTORY_SHOT, _SHEET_SHOT and _DECK_SHOT=<png> save the
// panel for each.

module.exports = async function docHistory (t) {
  const { js, step, waitFor, type, key, result, sleep, shot } = t
  const page = "((document.querySelector('.history-page') || {}).textContent || '')"
  const items = "document.querySelectorAll('.history-item').length"

  await js('window.__historyPauseMs = 1500')
  await js("document.querySelector('.sidebar .new-sheet').click()")
  await waitFor('kind choices', "!!document.querySelector('.kind-choice.kind-doc:not(:disabled)')")
  await js("document.querySelector('.kind-choice.kind-doc').click()")
  await waitFor('doc editor', "!!document.querySelector('.doc-body[contenteditable=\"true\"]')")
  await js("document.querySelector('.doc-body').focus()")
  await waitFor('doc focus', "document.activeElement === document.querySelector('.doc-body')")
  await type('First line')
  await waitFor('typed', "document.querySelector('.doc-body').textContent === 'First line'")
  await sleep(2500) // longer than the pause: a new version starts
  await key('Return')
  await type('Second line')
  await waitFor('typed again', "document.querySelector('.doc-body').textContent === 'First lineSecond line'")
  await sleep(800) // the editor sends its edits a moment later
  // A comment on "First", made after the version Restore brings back: its
  // highlight stays after the restore.
  const ED = "document.querySelector('.doc-body').editor"
  const commented = `(() => { const out = []; ${ED}.state.doc.descendants((n) => { if (n.isText && n.marks.some((m) => m.type.name === 'comment')) out.push(n.text) }); return out.join('|') })()`
  await js(`${ED}.chain().focus().setTextSelection({ from: 1, to: 6 }).run()`)
  await waitFor('comment button on', "!document.querySelector('.doc-tools .comment-button').disabled")
  await js("document.querySelector('.doc-tools .comment-button').click()")
  await waitFor('draft box', "document.activeElement === document.querySelector('.doc-comments .draft textarea')")
  await type('Too short?')
  await waitFor('comment button', "[...document.querySelectorAll('.doc-comments button.primary')].some((b) => b.textContent === 'Comment' && !b.disabled)")
  await js("[...document.querySelectorAll('.doc-comments button.primary')].find((b) => b.textContent === 'Comment').click()")
  await waitFor('commented', `${commented} === 'First'`)
  await sleep(800)

  const open = async () => {
    await js("document.querySelector('.more-button').click()")
    await waitFor('file menu', "!!document.querySelector('.more-menu .version-history')")
    await js("document.querySelector('.more-menu .version-history').click()")
    await waitFor('history open', `!!document.querySelector('.history') && ${items} >= 2`)
  }
  await open()
  await waitFor('newest marks the second line', `${page}.includes('Second line') && [...document.querySelectorAll('.history-page ins')].some((x) => x.textContent.includes('Second line'))`)
  if (await js("!!document.querySelector('.doc-body[contenteditable=\"true\"]') && document.querySelector('.doc-live').offsetParent !== null")) throw new Error('the editor still shows')
  await shot('PEAROFFICE_SMOKE_HISTORY_SHOT', 300)
  await js("document.querySelectorAll('.history-item')[1].click()")
  await waitFor('older shows the first line only', `${page}.includes('First line') && !${page}.includes('Second line')`)
  result.list = true
  step('versions listed and shown')

  const { clipboard } = require('electron')
  await js("document.querySelector('.history-copy').click()")
  await waitFor('copied note', "!!document.querySelector('.history .toast')")
  const copied = String(await clipboard.readText())
  if (copied.trim() !== 'First line') throw new Error('copied ' + JSON.stringify(copied))
  result.copy = true
  step('copy')

  await sleep(1600) // so the restore is a version of its own
  await js("document.querySelector('.history-restore').click()")
  await waitFor('asks first', "!!document.querySelector('.history-restore-yes')")
  await js("document.querySelector('.history-restore-yes').click()")
  await waitFor('restored', "!document.querySelector('.history') && document.querySelector('.doc-body').textContent === 'First line' && !!document.querySelector('.doc .toast')")
  await waitFor('comment kept its text', `${commented} === 'First' && (document.querySelector('.doc-body .doc-comment') || {}).textContent === 'First'`)
  // The restore is an edit like any other: kept after the history reopens.
  await sleep(800)
  await open()
  await waitFor('current is the restored text', `${page}.includes('First line') && [...document.querySelectorAll('.history-page del')].some((x) => x.textContent.includes('Second line'))`)
  await js("document.querySelector('.history-close').click()")
  await waitFor('closed', "!document.querySelector('.history') && document.querySelector('.doc-body').textContent === 'First line'")
  result.restore = true
  step('restore')

  // A sheet: an old version as a grid with its changes, and Restore.
  const ask = (method, args = {}) => js('window.pearoffice.call(' + JSON.stringify(method) + ', ' + JSON.stringify(args) + ')')
  const openMenu = async () => {
    await js("document.querySelector('.more-button').click()")
    await waitFor('file menu', "!!document.querySelector('.more-menu .version-history')")
    await js("document.querySelector('.more-menu .version-history').click()")
  }
  const sheetId = (await ask('sheet:create', { title: 'Costs' })).sheetId
  await ask('sheet:setCell', { sheetId, row: 1, col: 1, input: '5' })
  await sleep(1700)
  await ask('sheet:setCell', { sheetId, row: 1, col: 1, input: '7' })
  await ask('sheet:setCell', { sheetId, row: 2, col: 1, input: '=A1*2' })
  await waitFor('Costs listed', "[...document.querySelectorAll('.sheet-link')].some((b) => b.textContent.includes('Costs'))")
  await js("[...document.querySelectorAll('.sheet-link')].find((b) => b.textContent.includes('Costs')).click()")
  await waitFor('sheet open', "!!document.querySelector('.grid')")
  await openMenu()
  const cell = (r, c) => `(document.querySelectorAll('.history-grid tbody tr')[${r - 1}] || { children: [] }).children[${c}]`
  await waitFor('newest sheet version', `${items} >= 2 && !!${cell(1, 1)} && ${cell(1, 1)}.textContent === '7' && ${cell(1, 1)}.classList.contains('v-changed') && ${cell(1, 1)}.title === 'Was: 5' && ${cell(2, 1)}.textContent === '14' && ${cell(2, 1)}.classList.contains('v-add')`)
  await shot('PEAROFFICE_SMOKE_HISTORY_SHEET_SHOT', 300)
  await js("document.querySelectorAll('.history-item')[1].click()")
  await waitFor('older sheet version', `!!${cell(1, 1)} && ${cell(1, 1)}.textContent === '5' && document.querySelectorAll('.history-grid tbody tr').length === 1`)
  await js("document.querySelector('.history-restore').click()")
  await waitFor('asks first', "!!document.querySelector('.history-restore-yes')")
  await js("document.querySelector('.history-restore-yes').click()")
  await waitFor('sheet restored', `!document.querySelector('.history') && window.pearoffice.call('sheet:view', { sheetId: ${JSON.stringify(sheetId)} }).then((v) => v.cells.map((c) => c.display).join() === '5')`)
  result.sheet = true
  step('a sheet')

  // A deck: slides added later marked New, and Restore.
  const deckId = (await ask('slides:create', { title: 'Talk' })).sheetId
  await waitFor('Talk listed', "[...document.querySelectorAll('.sheet-link')].some((b) => b.textContent.includes('Talk'))")
  await js("[...document.querySelectorAll('.sheet-link')].find((b) => b.textContent.includes('Talk')).click()")
  const count = "document.querySelectorAll('.slide-thumbs .slide-thumb[data-id]').length"
  await waitFor('deck open', `!!document.querySelector('.slide-stage') && ${count} === 1`)
  await sleep(1700)
  await js("document.querySelector('.slide-add .add-slide').click()")
  await waitFor('two slides', `${count} === 2`)
  await sleep(800)
  await openMenu()
  await waitFor('newest deck version', `${items} >= 2 && document.querySelectorAll('.history-deck .history-slide').length === 2 && document.querySelectorAll('.history-deck .history-slide.v-new').length === 1`)
  await shot('PEAROFFICE_SMOKE_HISTORY_DECK_SHOT', 500)
  await js("document.querySelectorAll('.history-item')[1].click()")
  await waitFor('older deck version', "document.querySelectorAll('.history-deck .history-slide').length === 1")
  await js("document.querySelector('.history-restore').click()")
  await waitFor('asks first', "!!document.querySelector('.history-restore-yes')")
  await js("document.querySelector('.history-restore-yes').click()")
  await waitFor('deck restored', `!document.querySelector('.history') && ${count} === 1`)
  result.deck = !!deckId
  step('a deck')

  return result.list && result.copy && result.restore && result.sheet && result.deck
}
