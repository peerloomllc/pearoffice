// The AppImage's own menu entry and icon (desktop/appimage.js).

const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { installMenuEntry, menuEntry } = require('../desktop/appimage')

const image = { resize: ({ width }) => ({ toPNG: () => Buffer.from('png' + width) }) }

test('an AppImage adds a menu entry named for its window, with an icon', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-appimage-'))
  assert.equal(installMenuEntry({ appImage: '/apps/Pear Office.AppImage', image, dataHome: home, refresh: false }), true)
  const entry = fs.readFileSync(path.join(home, 'applications', 'pearoffice-desktop.desktop'), 'utf8')
  assert.match(entry, /^Exec="\/apps\/Pear Office\.AppImage" %U$/m)
  assert.match(entry, /^Icon=pearoffice-desktop$/m)
  assert.match(entry, /^StartupWMClass=pearoffice-desktop$/m)
  assert.match(entry, /^MimeType=x-scheme-handler\/pearoffice;.*text\/csv;.*application\/pdf;$/m)
  assert.equal(fs.readFileSync(path.join(home, 'icons', 'hicolor', '512x512', 'apps', 'pearoffice-desktop.png'), 'utf8'), 'png512')
  assert.equal(installMenuEntry({ appImage: '/apps/Pear Office.AppImage', image, dataHome: home, refresh: false }), false, 'nothing to change the second time')
  assert.equal(installMenuEntry({ appImage: '/elsewhere/PearOffice.AppImage', image, dataHome: home, refresh: false }), true, 'moved: rewritten')
  assert.equal(fs.readFileSync(path.join(home, 'applications', 'pearoffice-desktop.desktop'), 'utf8'), menuEntry('/elsewhere/PearOffice.AppImage'))
  assert.equal(installMenuEntry({ appImage: undefined, image, dataHome: home, refresh: false }), false, 'not an AppImage: nothing')
  fs.rmSync(home, { recursive: true })
})
