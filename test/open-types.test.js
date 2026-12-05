// The office files PearOffice offers to open on a computer
// (desktop/open-types.js), registered without becoming the default app:
// build/installer.nsh on Windows, package.json for macOS and Linux, and the
// AppImage's own menu entry (desktop/appimage.js).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const { OPEN_TYPES } = require('../desktop/open-types')
const { menuEntry } = require('../desktop/appimage')

const desktop = path.join(__dirname, '..', 'desktop')
const nsh = fs.readFileSync(path.join(desktop, 'build', 'installer.nsh'), 'utf8')
const build = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8')).build
const exts = OPEN_TYPES.map((t) => t.ext)
const mimes = OPEN_TYPES.map((t) => t.mime)

test('Windows: every type offers PearOffice and is taken back out on uninstall', () => {
  for (const e of exts) {
    assert.equal(nsh.includes('Software\\Classes\\.' + e + '\\OpenWithProgids" "PearOffice.File" ""'), true, e)
    assert.equal(nsh.includes('DeleteRegValue SHELL_CONTEXT "Software\\Classes\\.' + e + '\\OpenWithProgids" "PearOffice.File"'), true, e)
  }
  assert.equal((nsh.match(/OpenWithProgids" "PearOffice.File" ""/g) || []).length, exts.length)
})

test('Windows: no type is made PearOffice by default, and the installer uses the script', () => {
  assert.equal(/Software\\Classes\\\.[a-z]+" ""/.test(nsh), false)
  assert.equal(build.nsis.include, 'build/installer.nsh')
})

test('macOS: the same types, offered as an alternative only', () => {
  assert.deepEqual(build.mac.fileAssociations.flatMap((a) => a.ext), exts)
  assert.deepEqual(build.mac.fileAssociations.map((a) => a.rank), build.mac.fileAssociations.map(() => 'Alternate'))
  assert.equal(build.fileAssociations, undefined)
})

test('Linux: the same types in the deb and AppImage menu entries', () => {
  assert.deepEqual(build.linux.mimeTypes, mimes)
  assert.deepEqual(build.deb.mimeTypes, mimes)
  const line = menuEntry('/x/PearOffice.AppImage').split('\n').find((l) => l.startsWith('MimeType='))
  assert.equal(line, 'MimeType=' + ['x-scheme-handler/pearoffice', ...mimes].join(';') + ';')
})

test('the module ships in the app', () => {
  assert.equal(build.files.includes('open-types.js'), true)
})

test('fileIn: the first argument that is a file, a file:// address included', () => {
  const { fileIn } = require('../desktop/open-types')
  const os = require('os')
  const { pathToFileURL } = require('url')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'po-filein-'))
  const csv = path.join(dir, 'garden list.csv')
  fs.writeFileSync(csv, 'a,b\n1,2\n')
  try {
    assert.equal(fileIn(['--flag', 'pearoffice://join/x', dir, csv]), csv)
    assert.equal(fileIn([pathToFileURL(csv).href]), csv)
    assert.equal(fileIn(['--allow-file-access-from-files', path.join(dir, 'missing.csv')]), null)
    assert.equal(fileIn([]), null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
