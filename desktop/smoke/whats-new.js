// Smoke test part "whats-new": the pop-up after an update
// (src/ui/WhatsNew.jsx). The newest notes, once; after skipping versions
// their notes come together;
// OK, Esc and About's What's new; nothing at the next start.
// PEAROFFICE_SMOKE_WHATS_NEW_SHOT=<png> saves the pop-up.

const path = require('node:path')

module.exports = async function whatsNewPart (t) {
  const { js, wc, step, waitFor, key, sleep, result, shot } = t
  const entries = require(path.join(process.env.PEAROFFICE_SMOKE_ROOT, 'whats-new.json'))
  const { version } = require(path.join(process.env.PEAROFFICE_SMOKE_ROOT, 'package.json'))
  const ask = (method, args = {}) => js('window.pearoffice.call(' + JSON.stringify(method) + ', ' + JSON.stringify(args) + ')')
  const again = async () => {
    await new Promise((resolve) => { wc.once('did-finish-load', resolve); wc.reload() })
    await waitFor('ui back', "!!document.querySelector('.new-sheet')")
  }
  const items = "document.querySelectorAll('.whats-new li').length"
  const count = (list) => list.reduce((n, e) => n + e.sections.reduce((m, s) => m + s.items.length, 0), 0)
  // A release runs this after the version went up and before its notes are
  // written, so nothing here needs notes for this very version.
  const see = async (from) => { await ask('app:setWhatsNewSeen', { version: from }); await again(); await waitFor('pop-up', "!!document.querySelector('.whats-new')") }

  await sleep(1500) // a first start may show this version's own
  await see(entries[1].version)
  const shown = await js(items)
  if (shown !== count([entries[0]])) throw new Error('shows ' + shown + ' items')
  await shot('PEAROFFICE_SMOKE_WHATS_NEW_SHOT', 300)
  await js("document.querySelector('.whats-new .wide').click()")
  await waitFor('closed', "!document.querySelector('.whats-new')")
  if ((await ask('app:whatsNewSeen')).seen !== version) throw new Error('not kept as seen')
  step('the newest notes, once')

  await again()
  await sleep(1500)
  if (await js("!!document.querySelector('.whats-new')")) throw new Error('shown twice')
  step('not at the next start')

  await see(entries[2].version)
  const both = await js(items)
  if (both !== count(entries.slice(0, 2))) throw new Error('two versions show ' + both + ' items')
  const heads = await js("[...document.querySelectorAll('.whats-new h3')].map((h) => h.textContent)")
  if (new Set(heads).size !== heads.length) throw new Error('headings twice: ' + heads.join())
  await key('Escape')
  await waitFor('closed by Esc', "!document.querySelector('.whats-new')")
  step('skipped versions together, Esc')

  await js("document.querySelector('[aria-label=\"About PearOffice\"]').click()")
  await waitFor('about', "!!document.querySelector('.about-notes')")
  await js("document.querySelector('.about-notes').click()")
  await waitFor('every version', `document.querySelectorAll('.whats-new-version').length === ${entries.length}`)
  step('from About')
  result.ok = true
  return true
}
