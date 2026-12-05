// desktop/data-folder.js: the pointer, the move at start and a missing folder
// (proposals/2026-12-01-data-folder.md).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const df = require('../desktop/data-folder')

function setup () {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'po-datafolder-'))
  const appData = path.join(base, 'AppData')
  const def = path.join(appData, 'pearoffice-desktop')
  fs.mkdirSync(path.join(def, 'data', 'store'), { recursive: true })
  fs.writeFileSync(path.join(def, 'data', 'store', 'core'), Buffer.alloc(5000, 7))
  fs.writeFileSync(path.join(def, 'Preferences'), '{"zoom":1}')
  return { base, appData, def, pointer: df.pointerPath(appData), done: () => fs.rmSync(base, { recursive: true, force: true }) }
}

test('no pointer: the default folder', () => {
  const t = setup()
  assert.deepEqual(df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def }), { root: t.def })
  t.done()
})

test('a waiting move copies everything, then removes the old files but keeps the pointer', () => {
  const t = setup()
  const to = path.join(t.base, 'D', 'PearOffice Data')
  df.writePointer(t.pointer, { path: to, moveFrom: t.def })
  const r = df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def })
  assert.equal(r.root, to)
  assert.equal(r.moved, true)
  assert.equal(fs.readFileSync(path.join(to, 'data', 'store', 'core')).length, 5000)
  assert.equal(fs.readFileSync(path.join(to, 'Preferences'), 'utf8'), '{"zoom":1}')
  assert.equal(fs.existsSync(path.join(to, df.POINTER_NAME)), false, 'the pointer is not copied')
  assert.deepEqual(fs.readdirSync(t.def), [df.POINTER_NAME], 'only the pointer is left in AppData')
  assert.deepEqual(df.readPointer(t.pointer), { path: to })
  // The next start uses it without moving again.
  assert.deepEqual(df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def }), { root: to })
  t.done()
})

test('moving back to the default folder clears the pointer', () => {
  const t = setup()
  const away = path.join(t.base, 'D', 'away')
  df.writePointer(t.pointer, { path: away, moveFrom: t.def })
  df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def })
  df.writePointer(t.pointer, { path: t.def, moveFrom: away })
  const r = df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def })
  assert.equal(r.root, t.def)
  assert.equal(fs.existsSync(t.pointer), false)
  assert.equal(fs.existsSync(away), false)
  assert.equal(fs.readFileSync(path.join(t.def, 'data', 'store', 'core')).length, 5000)
  t.done()
})

test('a move into a folder with files is refused and nothing changes', () => {
  const t = setup()
  const to = path.join(t.base, 'busy')
  fs.mkdirSync(to)
  fs.writeFileSync(path.join(to, 'mine.txt'), 'x')
  df.writePointer(t.pointer, { path: to, moveFrom: t.def })
  const r = df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def })
  assert.equal(r.root, t.def)
  assert.match(r.moveError, /not empty/)
  assert.equal(fs.existsSync(t.pointer), false)
  assert.equal(fs.readFileSync(path.join(t.def, 'data', 'store', 'core')).length, 5000)
  assert.deepEqual(fs.readdirSync(to), ['mine.txt'])
  t.done()
})

test('a copy that fails takes the half-made copy away and keeps the old folder', { skip: process.getuid && process.getuid() === 0 }, () => {
  const t = setup()
  const to = path.join(t.base, 'D', 'new')
  const unreadable = path.join(t.def, 'data', 'store', 'core')
  fs.chmodSync(unreadable, 0o000)
  df.writePointer(t.pointer, { path: to, moveFrom: t.def })
  const r = df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def })
  fs.chmodSync(unreadable, 0o644)
  assert.equal(r.root, t.def)
  assert.ok(r.moveError)
  assert.equal(fs.existsSync(to), false)
  assert.equal(fs.readFileSync(unreadable).length, 5000)
  t.done()
})

test('a missing folder is reported, never made empty', () => {
  const t = setup()
  const gone = path.join(t.base, 'E', 'unplugged')
  df.writePointer(t.pointer, { path: gone })
  const r = df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def })
  assert.deepEqual(r, { root: t.def, missing: gone })
  assert.equal(fs.existsSync(gone), false)
  assert.deepEqual(df.readPointer(t.pointer), { path: gone }, 'the choice is kept for Try again')
  t.done()
})

test('a pointer saved with a byte-order mark still reads', () => {
  const t = setup()
  fs.mkdirSync(path.dirname(t.pointer), { recursive: true })
  fs.writeFileSync(t.pointer, '\uFEFF{"path":"X:\\\\data"}')
  assert.deepEqual(df.readPointer(t.pointer), { path: 'X:\\data' })
  t.done()
})

// On Windows, Electron 44's fs.cpSync ended the app partway through the move,
// with no error, so a moved PearOffice never opened (2026-12-04). Linux cannot
// show the crash, so keep it out of the file.
test('the move does not use fs.cpSync', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'data-folder.js'), 'utf8')
  assert.equal(/\.cpSync\(/.test(code), false)
})
