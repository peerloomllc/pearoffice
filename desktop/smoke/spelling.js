// Smoke test part "spelling": on a first start a misspelled word gets
// suggestions, every language's list is in the app and none is fetched.

const { app, Menu, session } = require('electron')
const { putLists } = require('../spellcheck')
const { resolvePaths } = require('../paths')

module.exports = async function spelling (t) {
  const { wc, js, step, waitFor, type, sleep, result } = t
  const ses = session.defaultSession
  const fetched = []
  ses.on('spellcheck-dictionary-download-begin', (_e, code) => fetched.push(code))

  await js("document.querySelector('.sidebar .new-sheet').click()")
  await waitFor('kind choices', "!!document.querySelector('.kind-choice.kind-doc:not(:disabled)')")
  await js("document.querySelector('.kind-choice.kind-doc').click()")
  await waitFor('the document', "!!document.querySelector('.doc-body[contenteditable=\"true\"]')")
  await js("document.querySelector('.doc-body').focus()")
  await waitFor('doc focus', "document.activeElement === document.querySelector('.doc-body')")
  await type('say helllo now ')

  // The menu is kept instead of shown.
  let menu = null
  Menu.buildFromTemplate = (items) => { menu = items; return { popup () {} } }
  const labels = async () => {
    const at = await js("(() => { const n = document.querySelector('.doc-body p').firstChild; const r = document.createRange(); r.setStart(n, 5); r.setEnd(n, 9); const b = r.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } })()")
    menu = null
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, button: 'right', clickCount: 1, ...at })
    for (let i = 0; i < 20 && !menu; i++) await sleep(50)
    return (menu || []).map((m) => m.label || m.role || '-')
  }
  // The list is read in the background, and only new text is looked at again.
  for (let i = 0; i < 20; i++) {
    result.menu = await labels()
    if (result.menu.includes('Add to dictionary')) break
    await type('and ')
    await sleep(300)
  }
  if (!result.menu.includes('hello')) throw new Error('no suggestion: ' + result.menu.join(', '))
  menu.find((m) => m.label === 'hello').click()
  await waitFor('the suggestion in place', "document.querySelector('.doc-body p').textContent.startsWith('say hello now')")
  step('a suggestion on the first start')

  if (process.platform !== 'darwin') {
    const was = ses.getSpellCheckerLanguages()
    const all = ses.availableSpellCheckerLanguages
    const ready = new Set()
    ses.on('spellcheck-dictionary-initialized', (_e, code) => ready.add(code))
    putLists(resolvePaths({ packaged: app.isPackaged, resourcesPath: process.resourcesPath }).spelling, all)
    ses.setSpellCheckerLanguages([])
    ses.setSpellCheckerLanguages(all)
    for (let i = 0; i < 200 && ready.size + fetched.length < all.length; i++) await sleep(100)
    const missing = all.filter((code) => !ready.has(code))
    if (fetched.length || missing.length) throw new Error('no list in the app for ' + (fetched.join(', ') || missing.join(', ')))
    ses.setSpellCheckerLanguages(was)
    result.languages = all.length
    step('every language, none fetched')
  }
  return true
}
