// The spelling lists are part of the app (scripts/spelling-lists.js), so none is
// fetched from Google, where Electron gets them from. Not on a Mac, which checks
// spelling itself. As in PearNote.
const { app, session } = require('electron')
const fs = require('fs')
const path = require('path')

// Nothing answers here. To be set before the app's first wait: Electron asks for a
// list it does not have as soon as the app has started.
function neverFetch () {
  session.defaultSession.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:1/')
}

const DEFAULTS = { en: 'en-US', pt: 'pt-BR' }

// The list for a language as Electron names it: "de" is de-DE-3-0.bdic.
function listFor (code, files) {
  const base = code.split('-')[0]
  const exact = (c) => files.find((f) => f.startsWith(c + '-') && /^\d+-\d+\.bdic$/.test(f.slice(c.length + 1)))
  return exact(code) || exact(DEFAULTS[base] || base) || files.find((f) => f.startsWith(base + '-') && f.endsWith('.bdic'))
}

const folder = () => path.join(app.getPath('sessionData'), 'Dictionaries')

// Puts the lists for these languages where Electron looks for them. True if one was
// not there yet.
function putLists (lists, codes) {
  const files = fs.readdirSync(lists)
  let added = false
  for (const code of codes) {
    const name = listFor(code, files)
    if (!name || fs.existsSync(path.join(folder(), name))) continue
    const to = path.join(folder(), name)
    fs.mkdirSync(folder(), { recursive: true })
    fs.copyFileSync(path.join(lists, name), to + '.part')
    fs.renameSync(to + '.part', to)
    added = true
  }
  return added
}

function useOwnLists (lists) {
  const ses = session.defaultSession
  const codes = ses.getSpellCheckerLanguages()
  // Electron may have looked already. It looks again when the languages change.
  if (putLists(lists, codes)) {
    ses.setSpellCheckerLanguages([])
    ses.setSpellCheckerLanguages(codes)
  }
}

module.exports = { neverFetch, useOwnLists, putLists, listFor }
