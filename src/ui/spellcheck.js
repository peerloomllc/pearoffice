// Settings > Typing > Check spelling, per device (on unless turned off).
// Every editor inherits the page's spellcheck attribute, so this one
// switch covers documents, slides, notes and sheet cells at once.

import { readPref } from './prefs.js'

export const SPELLCHECK_KEY = 'pearoffice:spellcheck'

export function spellcheckOn () {
  return readPref(SPELLCHECK_KEY) !== '0'
}

function apply () {
  document.documentElement.setAttribute('spellcheck', spellcheckOn() ? 'true' : 'false')
}

export function followSpellcheck () {
  apply()
  window.addEventListener('pearoffice:pref', (e) => { if (e.detail && e.detail.key === SPELLCHECK_KEY) apply() })
}
