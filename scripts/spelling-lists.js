// The spelling lists that go into the Linux and Windows apps, so Electron does
// not have to fetch one: puts every list of the Electron version in desktop/,
// with their licences, in dist/spelling. They are part of the Electron release;
// @electron/get checks them against its checksums and keeps the download.
// As in PearNote.
//   node scripts/spelling-lists.js
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const { unzipSync } = require('fflate')

const root = path.join(__dirname, '..')
const out = path.join(root, 'dist', 'spelling')
const version = require(path.join(root, 'desktop', 'node_modules', 'electron', 'package.json')).version
const stamp = path.join(out, 'electron-version')

async function spellingLists () {
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === version) return out
  const { downloadArtifact } = await import(pathToFileURL(require.resolve('@electron/get', { paths: [path.join(root, 'desktop')] })))
  const zip = await downloadArtifact({ isGeneric: true, version, artifactName: 'hunspell_dictionaries.zip' })
  const files = unzipSync(fs.readFileSync(zip))
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  // Some languages have an older list too, which Electron no longer asks for: the
  // last one by number counts. xx-XX is Chromium's test list.
  const lists = {}
  for (const name of Object.keys(files).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const lang = (name.match(/^(.+?)-\d+-\d+\.bdic$/) || [])[1]
    if (lang) { if (lang !== 'xx-XX') lists[lang] = name } else fs.writeFileSync(path.join(out, name), files[name])
  }
  for (const name of Object.values(lists)) fs.writeFileSync(path.join(out, name), files[name])
  if (Object.keys(lists).length < 40 || !files.COPYING) throw new Error('hunspell_dictionaries.zip of Electron ' + version + ' has changed: ' + Object.keys(files).join(', '))
  fs.writeFileSync(stamp, version)
  return out
}

module.exports = { spellingLists }
if (require.main === module) spellingLists().then((dir) => console.log('spelling lists in ' + path.relative(root, dir)), (err) => { console.error(err); process.exit(1) })
