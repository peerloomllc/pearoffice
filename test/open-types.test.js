// desktop/build/installer.nsh: Windows "Open with" for the office types,
// without taking over the default app for any of them.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')

const nsh = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'build', 'installer.nsh'), 'utf8')
const EXTS = ['xlsx', 'xls', 'ods', 'csv', 'tsv', 'docx', 'odt', 'md', 'pptx', 'odp', 'pdf']

test('every office type offers PearOffice and is taken back out on uninstall', () => {
  for (const e of EXTS) {
    assert.equal(nsh.includes('Software\\Classes\\.' + e + '\\OpenWithProgids" "PearOffice.File" ""'), true, e)
    assert.equal(nsh.includes('DeleteRegValue SHELL_CONTEXT "Software\\Classes\\.' + e + '\\OpenWithProgids" "PearOffice.File"'), true, e)
  }
})

test('no type is made PearOffice by default', () => {
  assert.equal(/Software\\Classes\\\.[a-z]+" ""/.test(nsh), false)
})

test('the installer uses it', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'desktop', 'package.json'), 'utf8'))
  assert.equal(pkg.build.nsis.include, 'build/installer.nsh')
})
