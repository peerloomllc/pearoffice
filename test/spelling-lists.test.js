// Which spelling list belongs to a language (desktop/spellcheck.js). That each one
// loads is checked by the desktop smoke test, part "spelling".
const test = require('node:test')
const assert = require('node:assert')
const Module = require('node:module')

const load = Module._load
Module._load = (name, ...rest) => name === 'electron' ? {} : load(name, ...rest)
const { listFor } = require('../desktop/spellcheck')
Module._load = load

test('a language gets its own list, or the one Electron uses for it', () => {
  const files = ['COPYING', 'de-DE-3-0.bdic', 'electron-version', 'en-AU-10-1.bdic', 'en-GB-10-1.bdic', 'en-GB-oxendict-10-1.bdic', 'en-US-10-1.bdic', 'es-ES-3-0.bdic', 'pt-BR-3-0.bdic', 'pt-PT-3-0.bdic', 'sh-4-0.bdic', 'sq-3-0.bdic']
  const want = { de: 'de-DE-3-0', 'de-AT': 'de-DE-3-0', en: 'en-US-10-1', 'en-NZ': 'en-US-10-1', 'en-GB': 'en-GB-10-1', 'en-GB-oxendict': 'en-GB-oxendict-10-1', 'es-419': 'es-ES-3-0', pt: 'pt-BR-3-0', 'pt-PT': 'pt-PT-3-0', sh: 'sh-4-0', sq: 'sq-3-0' }
  for (const [code, name] of Object.entries(want)) assert.equal(listFor(code, files), name + '.bdic', code)
  for (const code of ['zh', 'ja', 'e']) assert.equal(listFor(code, files), undefined, code)
})
