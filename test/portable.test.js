// desktop/portable.js: a "portable" file beside the exe moves every folder
// Electron writes into "PearOffice Data" beside it, on Windows only.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { portableRoot, usePortableRoot } = require('../desktop/portable')

function fakeApp (packaged = true) {
  const paths = {}
  return { isPackaged: packaged, paths, setPath: (k, v) => { paths[k] = v } }
}

test('a portable file beside the exe makes a portable copy on Windows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'po-portable-'))
  const exe = path.join(dir, 'PearOffice.exe')
  assert.equal(portableRoot({ app: fakeApp(), platform: 'win32', execPath: exe }), null)
  fs.writeFileSync(path.join(dir, 'portable'), '')
  assert.equal(portableRoot({ app: fakeApp(), platform: 'win32', execPath: exe }), path.join(dir, 'PearOffice Data'))
  // Not on other systems, and not in a development run.
  assert.equal(portableRoot({ app: fakeApp(), platform: 'linux', execPath: exe }), null)
  assert.equal(portableRoot({ app: fakeApp(false), platform: 'win32', execPath: exe }), null)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('every folder Electron writes to goes inside the data folder', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'po-portable-root-'))
  const app = fakeApp()
  usePortableRoot(app, root)
  for (const name of ['userData', 'sessionData', 'crashDumps', 'logs', 'temp']) {
    assert.ok(app.paths[name].startsWith(root + path.sep), name)
    assert.ok(fs.existsSync(app.paths[name]), name)
  }
  fs.rmSync(root, { recursive: true, force: true })
})
