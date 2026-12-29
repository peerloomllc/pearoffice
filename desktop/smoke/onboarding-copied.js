// Smoke test part "onboarding-copied": the data folder is a copy, as after a move
// to another computer (src/ui/Copied.jsx). The page shows instead of the
// app, both buttons set the copy aside and open the welcome, one of them at
// the recovery phrase, and the copies stay in the data folder.
// PEAROFFICE_SMOKE_COPIED_SHOT=<png> saves the page.

const fs = require('node:fs')
const path = require('node:path')

module.exports = async function copiedData (t) {
  const { js, wc, step, waitFor, sleep, dataDir, result } = t
  const ask = (method, args = {}) => js('window.pearoffice.call(' + JSON.stringify(method) + ', ' + JSON.stringify(args) + ')')
  const copy = async () => {
    await js("window.__before = true; window.pearoffice.call('app:smokeCopyData'); true")
    await waitFor('the page', "!window.__before && !!document.querySelector('.copied-data')", 30000)
  }
  const press = (text) => js("window.__before = true; [...document.querySelectorAll('.copied-data button')].find((b) => b.textContent === " + JSON.stringify(text) + ').click(); true')
  const waitTitle = (want) => waitFor('card ' + want, "!window.__before && (document.querySelector('.ob-card:not(.copied-data) .ob-title') || {}).textContent === " + JSON.stringify(want), 30000)

  const { sheetId } = await ask('sheet:create', { title: 'Before the move' })
  const before = await ask('app:me')
  await copy()
  result.page = await js("document.querySelector('.copied-data').innerText")
  result.noApp = await js("!document.querySelector('.sidebar')")
  if (process.env.PEAROFFICE_SMOKE_COPIED_SHOT) { await sleep(400); fs.writeFileSync(process.env.PEAROFFICE_SMOKE_COPIED_SHOT, (await wc.capturePage()).toPNG()) }
  step('the page')

  await press('Start on this computer')
  await waitTitle('Welcome to PearOffice')
  result.empty = (await ask('sheet:list')).length === 0
  result.newIdentity = (await ask('app:me')).identity !== before.identity
  step('started on its own')

  await copy()
  await press('Restore from my recovery phrase')
  await waitTitle('Restore from my recovery phrase')
  // Only this once: the next start opens the welcome again.
  await js('window.__before = true'); wc.reload()
  await waitTitle('Welcome to PearOffice')
  step('the recovery phrase')

  const inData = path.join(dataDir, 'pearoffice')
  result.kept = fs.readdirSync(inData).filter((f) => f.startsWith('store')).sort()
  result.keptFull = result.kept.every((f) => fs.readdirSync(path.join(inData, f)).length > 0)
  return !!sheetId && /copied from another computer/.test(result.page) && /the copy stays on this computer/.test(result.page) && result.noApp &&
    result.empty && result.newIdentity && result.keptFull && result.kept.join(',') === 'store,store-copied,store-copied-2'
}
