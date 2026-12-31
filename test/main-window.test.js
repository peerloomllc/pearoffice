const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { createMainPlace } = require('../desktop/main-window')

class FakeWindow extends EventEmitter {
  constructor (bounds, visible = true) { super(); Object.assign(this, { bounds, visible, maximized: false, full: false }) }
  isDestroyed () { return false }
  isVisible () { return this.visible }
  getNormalBounds () { return this.bounds }
  isMaximized () { return this.maximized }
  isFullScreen () { return this.full }
  maximize () { this.maximized = true; this.visible = true }
  setFullScreen (on) { this.full = on }
}
const screens = (...areas) => ({ getAllDisplays: () => areas.map((workArea) => ({ workArea })), getPrimaryDisplay: () => ({ workArea: areas[0] }) })
const LAPTOP = { x: 0, y: 0, width: 1440, height: 900 }
const SECOND = { x: 1440, y: 0, width: 2560, height: 1440 }

function setup (t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-main-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  return (...areas) => createMainPlace({ screen: screens(...areas), dataDir })
}

test('the main window opens where it was, and on the screen that is left', (t) => {
  const place = setup(t)
  const first = place(LAPTOP, SECOND)
  assert.deepEqual(first.bounds(), { width: 1280, height: 820 })
  const there = { x: 1600, y: 50, width: 2000, height: 1200 }
  const w = new FakeWindow(there)
  first.follow(w, () => false)
  w.emit('close')
  assert.deepEqual(place(LAPTOP, SECOND).bounds(), there)
  // The second screen is unplugged: its size, as far as it fits, and no place.
  assert.deepEqual(place(LAPTOP).bounds(), { width: 1440, height: 900 })
})

test('a maximized window comes back maximized, one started in the tray once it shows', (t) => {
  const place = setup(t)
  const w = new FakeWindow({ x: 10, y: 10, width: 900, height: 700 })
  place(LAPTOP).follow(w, () => false)
  w.maximized = true
  w.emit('close')
  const again = new FakeWindow(w.bounds)
  place(LAPTOP).follow(again, () => false)
  assert.equal(again.maximized, true)
  const hidden = new FakeWindow(w.bounds, false)
  place(LAPTOP).follow(hidden, () => false)
  assert.equal(hidden.maximized, false)
  assert.equal(hidden.visible, false)
  hidden.visible = true
  hidden.emit('show')
  assert.equal(hidden.maximized, true)
})

test('a slide show does not count as full screen, and a broken file as none', (t) => {
  const place = setup(t)
  const w = new FakeWindow({ x: 10, y: 10, width: 900, height: 700 })
  place(LAPTOP).follow(w, () => true)
  w.full = true
  w.emit('close')
  assert.deepEqual(place(LAPTOP).bounds(), { width: 1280, height: 820 })
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-main-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  for (const text of ['', 'null', '[1', '{"bounds":{"x":"a"}}', '{"bounds":7}']) {
    fs.writeFileSync(path.join(dataDir, 'main-window.json'), text)
    assert.deepEqual(createMainPlace({ screen: screens(LAPTOP), dataDir }).bounds(), { width: 1280, height: 820 }, text)
  }
})
