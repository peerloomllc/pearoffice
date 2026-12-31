// Smoke test part "engine-restart": the sync engine is stopped while someone
// types in a sheet, a document and a deck (desktop/engine.js,
// src/ui/EngineStopped.jsx). The window locks, the engine starts again and
// nothing typed is lost, also when an edit is refused for a moment. After
// three stops there is a Restart button.
// PEAROFFICE_SMOKE_ENGINE_SHOT=<png> saves the locked window.

const fs = require('node:fs')

module.exports = async function engineRestart (t) {
  const { js, wc, step, waitFor, sleep, type, key, newSheet, result } = t
  const ask = (method, args = {}) => js('window.pearoffice.call(' + JSON.stringify(method) + ', ' + JSON.stringify(args) + ')')
  const LOCKED = "!!document.querySelector('.engine-stopped')"
  const stop = () => ask('app:smokeStopEngine')
  const running = () => waitFor('running again', '!(' + LOCKED + ')', 20000)
  const listed = async (kind) => (await ask('sheet:list')).find((f) => (f.kind || 'sheet') === kind)
  const newFile = async (kind) => {
    await js("document.querySelector('.sidebar .new-sheet').click()")
    await waitFor('kind choices', "!!document.querySelector('.kind-choice.kind-" + kind + "')")
    await js("document.querySelector('.kind-choice.kind-" + kind + "').click()")
  }

  // A sheet: a cell entered as the engine stops, and one being typed.
  await newSheet()
  const sheet = await listed('sheet')
  await type('one')
  await key('Return')
  await sleep(300)
  await type('two')
  await js("window.pearoffice.call('app:smokeStopEngine'); true")
  await key('Return')
  await running()
  const cell = async (row) => ((await ask('sheet:view', { sheetId: sheet.sheetId })).cells.find((c) => c.row === row && c.col === 1) || {}).input
  await waitFor('the first two cells shown', "[...document.querySelectorAll('.cell')].filter((c) => /^(one|two)$/.test(c.textContent)).length === 2")
  result.entered = (await cell(1)) + ',' + (await cell(2))
  step('a cell entered as it stopped')
  await type('thr')
  await stop()
  await waitFor('locked', LOCKED, 5000)
  result.message = await js("document.querySelector('.engine-stopped').textContent")
  await type('XX', 0) // not taken while locked
  await running()
  await type('ee')
  await key('Return')
  await sleep(500)
  result.halfTyped = await cell(3)
  step('a cell half typed')

  // A document and a deck: typing goes on to the moment it stops. A stop
  // more than three a minute would wait for the button, so start over.
  await ask('app:restartEngine')
  await running()
  await newFile('doc')
  await waitFor('document', "!!document.querySelector('.ProseMirror[contenteditable=true]')")
  await js("document.querySelector('.ProseMirror').focus(); true")
  const doc = await listed('doc')
  await type('before the stop', 10)
  await js("window.pearoffice.call('app:smokeStopEngine'); true")
  await waitFor('locked', LOCKED, 5000)
  if (process.env.PEAROFFICE_SMOKE_ENGINE_SHOT) fs.writeFileSync(process.env.PEAROFFICE_SMOKE_ENGINE_SHOT, (await wc.capturePage()).toPNG())
  await running()
  await type(' and after', 10)
  await sleep(1000)
  result.docText = await js("document.querySelector('.ProseMirror').textContent")
  const text = async (id) => js(`window.pearoffice.call('doc:state', { sheetId: ${JSON.stringify(id)}, withState: true }).then((s) => atob(s.state))`)
  result.docKept = (await text(doc.sheetId)).includes('after')
  await js('window.__old = true'); wc.reload()
  await waitFor('reopened', "!window.__old && (document.querySelector('.ProseMirror') || {}).textContent === 'before the stop and after'")
  step('a document')

  // Edits it refuses for a moment are kept and sent again, with one message
  // when that takes longer.
  const popups = "document.querySelectorAll('.popup').length"
  await js("document.querySelector('.doc-body').editor.commands.focus('end'); true")
  await ask('app:smokeRefuse', { times: 1 })
  await type(' refused', 10)
  await sleep(600)
  await type(' once', 10)
  await sleep(1500)
  result.refusedQuietly = await js(popups + ' === 0')
  await ask('app:smokeRefuse', { times: 3 })
  await type(' or more', 10)
  await waitFor('one message', popups + ' === 1', 5000)
  await js("document.querySelector('.popup button').click(); true")
  await sleep(2500)
  result.refusedOnce = await js(popups + ' === 0')
  await js('window.__old = true'); wc.reload()
  await waitFor('refused typing kept', "!window.__old && (document.querySelector('.ProseMirror') || {}).textContent === 'before the stop and after refused once or more'")
  step('a refused edit in a document')

  await newFile('slides')
  const count = "document.querySelectorAll('.slide-thumbs .slide-thumb[data-id]').length"
  await waitFor('deck', `!!document.querySelector('.slides .slide-stage .slide') && ${count} === 1`)
  await js("window.pearoffice.call('app:smokeStopEngine'); document.querySelector('.slide-add .add-slide').click(); true")
  await waitFor('locked', LOCKED, 5000)
  await running()
  await sleep(1000)
  await js('window.__old = true'); wc.reload()
  await waitFor('deck reopened', "!window.__old && !!document.querySelector('.slides .slide-stage .slide')")
  await waitFor('two slides', count + ' === 2')
  step('a deck')

  await ask('app:smokeRefuse', { times: 1 })
  await js("document.querySelector('.slide-add .add-slide').click(); true")
  await sleep(600)
  await js("document.querySelector('.slide-add .add-slide').click(); true")
  await sleep(1500)
  await js('window.__old = true'); wc.reload()
  await waitFor('refused slide kept', '!window.__old && ' + count + ' === 4')
  step('a refused edit in a deck')

  // Three stops in a minute: it waits for the button.
  for (let i = 0; i < 3 && !(await js("!!document.querySelector('.engine-stopped button')")); i++) {
    await stop()
    await waitFor('locked', LOCKED, 5000)
    await waitFor('running or stopped', '!(' + LOCKED + ") || !!document.querySelector('.engine-stopped button')", 20000)
  }
  result.stopped = await js("document.querySelector('.engine-stopped-card p').textContent")
  await js("document.querySelector('.engine-stopped button').click(); true")
  await running()
  result.listAfter = (await ask('sheet:list')).length
  step('the Restart button')

  return result.entered === 'one,two' && result.message === 'PearOffice is starting again. One moment.' && result.halfTyped === 'three' &&
    result.docText === 'before the stop and after' && result.docKept && result.refusedQuietly && result.refusedOnce && result.listAfter === 3
}
