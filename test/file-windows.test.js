const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { createFileWindows } = require('../desktop/file-windows')

class FakeWindow extends EventEmitter {
  constructor (opts) {
    super()
    this._bounds = { x: opts.x || 0, y: opts.y || 0, width: opts.width || 800, height: opts.height || 600 }
    this._destroyed = false
    this.loaded = null
  }
  isDestroyed () { return this._destroyed }
  getNormalBounds () { return { ...this._bounds } }
  isMaximized () { return false }
  isFullScreen () { return false }
  isMinimized () { return false }
  maximize () {}
  setFullScreen () {}
  restore () {}
  show () {}
  focus () {}
  setTitle () {}
  loadFile (file, opts) { this.loaded = { file, opts } }
  close () {
    this.emit('close')
    this._destroyed = true
    this.emit('closed')
  }
}

test('moved() updates window listeners so move and close track the new file ID', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-fw-'))
  try {
    const display = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } }
    const fw = createFileWindows({
      BrowserWindow: FakeWindow,
      screen: { getAllDisplays: () => [display], getDisplayMatching: () => display, getPrimaryDisplay: () => display },
      uiFile: 'index.html',
      dataDir: dir,
      preload: 'preload.js',
      icon: 'icon.png',
      smoke: true,
      guard: () => {},
      mainWindow: () => null,
      isQuitting: () => false
    })
    const from = 'aaaaaaaaaaaaaaaa'
    const to = 'bbbbbbbbbbbbbbbb'
    const w = fw.openWindow(from)
    assert.deepEqual(fw.ids(), [from])

    fw.moved(from, to)
    assert.deepEqual(fw.ids(), [to])

    // Moving the window after a key rotation updates the new ID, not the old one.
    w._bounds.x = 123
    w.emit('move')
    fw.flush()
    const afterMove = JSON.parse(fs.readFileSync(path.join(dir, 'windows.json'), 'utf8'))
    assert.deepEqual(afterMove.map((x) => x.sheetId), [to])
    assert.equal(afterMove[0].bounds.x, 123)

    // Closing the window removes the new ID from both open map and windows.json.
    w.close()
    fw.flush()
    assert.deepEqual(fw.ids(), [])
    const afterClose = JSON.parse(fs.readFileSync(path.join(dir, 'windows.json'), 'utf8'))
    assert.deepEqual(afterClose, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
