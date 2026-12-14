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

// A start as the app runs it: a waiting move is run (desktop/moving.js does
// it with a window), then the lock let go.
async function start (t) {
  const r = df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def })
  if (!r.pending) return r
  try { return await df.finishMove(r.pending, { pointerFile: t.pointer, defaultRoot: t.def }) } finally { r.unlock() }
}

test('no pointer: the default folder', () => {
  const t = setup()
  assert.deepEqual(df.resolveDataRoot({ pointerFile: t.pointer, defaultRoot: t.def }), { root: t.def })
  t.done()
})

test('a waiting move copies everything, then removes the old files but keeps the pointer', async () => {
  const t = setup()
  const to = path.join(t.base, 'D', 'PearOffice Data')
  df.writePointer(t.pointer, { path: to, moveFrom: t.def })
  const r = await start(t)
  assert.equal(r.root, to)
  assert.equal(r.moved, true)
  assert.equal(fs.readFileSync(path.join(to, 'data', 'store', 'core')).length, 5000)
  assert.equal(fs.readFileSync(path.join(to, 'Preferences'), 'utf8'), '{"zoom":1}')
  assert.equal(fs.existsSync(path.join(to, df.POINTER_NAME)), false, 'the pointer is not copied')
  assert.deepEqual(fs.readdirSync(t.def), [df.POINTER_NAME], 'only the pointer is left in AppData')
  assert.deepEqual(df.readPointer(t.pointer), { path: to })
  // The next start uses it without moving again.
  assert.deepEqual(await start(t), { root: to })
  t.done()
})

test('moving back to the default folder clears the pointer', async () => {
  const t = setup()
  const away = path.join(t.base, 'D', 'away')
  df.writePointer(t.pointer, { path: away, moveFrom: t.def })
  await start(t)
  df.writePointer(t.pointer, { path: t.def, moveFrom: away })
  const r = await start(t)
  assert.equal(r.root, t.def)
  assert.equal(fs.existsSync(t.pointer), false)
  assert.equal(fs.existsSync(away), false)
  assert.equal(fs.readFileSync(path.join(t.def, 'data', 'store', 'core')).length, 5000)
  t.done()
})

test('a move into a folder with files is refused and nothing changes', async () => {
  const t = setup()
  const to = path.join(t.base, 'busy')
  fs.mkdirSync(to)
  fs.writeFileSync(path.join(to, 'mine.txt'), 'x')
  df.writePointer(t.pointer, { path: to, moveFrom: t.def })
  const r = await start(t)
  assert.equal(r.root, t.def)
  assert.match(r.moveError, /not empty/)
  assert.equal(fs.existsSync(t.pointer), false)
  assert.equal(fs.readFileSync(path.join(t.def, 'data', 'store', 'core')).length, 5000)
  assert.deepEqual(fs.readdirSync(to), ['mine.txt'])
  t.done()
})

test('a copy that fails takes the half-made copy away and keeps the old folder', { skip: process.getuid && process.getuid() === 0 }, async () => {
  const t = setup()
  const to = path.join(t.base, 'D', 'new')
  const unreadable = path.join(t.def, 'data', 'store', 'core')
  fs.chmodSync(unreadable, 0o000)
  df.writePointer(t.pointer, { path: to, moveFrom: t.def })
  const r = await start(t)
  fs.chmodSync(unreadable, 0o644)
  assert.equal(r.root, t.def)
  assert.ok(r.moveError)
  assert.equal(fs.existsSync(to), false)
  assert.equal(fs.readFileSync(unreadable).length, 5000)
  t.done()
})

test('a missing folder is reported, never made empty', async () => {
  const t = setup()
  const gone = path.join(t.base, 'E', 'unplugged')
  df.writePointer(t.pointer, { path: gone })
  const r = await start(t)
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

test('a second start during a move waits for it, then uses the new folder', (t) => {
  const s = setup()
  t.after(s.done)
  const to = path.join(s.base, 'D', 'PearOffice Data')
  df.writePointer(s.pointer, { path: to, moveFrom: s.def })
  // Another running process holds the move lock and has copied half.
  const other = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  t.after(() => other.kill())
  const lock = df.moveLockPath(s.pointer)
  assert.equal(path.dirname(lock), s.appData, 'the lock is outside the data folders')
  fs.writeFileSync(lock, String(other.pid))
  fs.mkdirSync(to, { recursive: true })
  fs.writeFileSync(path.join(to, 'Preferences'), '{"zoom":1}')
  let waits = 0
  const r = df.resolveDataRoot({
    pointerFile: s.pointer,
    defaultRoot: s.def,
    wait: () => {
      waits++
      // The pointer and old folder are untouched while the other moves.
      assert.deepEqual(df.readPointer(s.pointer), { path: to, moveFrom: s.def })
      assert.equal(fs.existsSync(path.join(s.def, 'data', 'store', 'core')), true)
      if (waits < 3) return
      // The other finishes and lets go.
      fs.cpSync(path.join(s.def, 'data'), path.join(to, 'data'), { recursive: true })
      fs.rmSync(path.join(s.def, 'data'), { recursive: true })
      fs.rmSync(path.join(s.def, 'Preferences'))
      df.writePointer(s.pointer, { path: to })
      fs.rmSync(lock)
    }
  })
  assert.equal(waits, 3)
  assert.equal(r.root, to)
  assert.equal(r.waited, true)
  assert.equal(r.moved, undefined, 'it did not move again')
  assert.equal(fs.existsSync(lock), false)
})

test('a move lock left by a crashed start is taken over, and unlock lets go', async (t) => {
  const s = setup()
  t.after(s.done)
  const to = path.join(s.base, 'D', 'PearOffice Data')
  df.writePointer(s.pointer, { path: to, moveFrom: s.def })
  const lock = df.moveLockPath(s.pointer)
  const gone = require('child_process').spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' })
  fs.writeFileSync(lock, gone.stdout.trim())
  const r = df.resolveDataRoot({ pointerFile: s.pointer, defaultRoot: s.def, wait: () => { throw new Error('should not wait') } })
  assert.deepEqual(r.pending, { path: to, moveFrom: s.def })
  const seen = []
  const m = await df.finishMove(r.pending, { pointerFile: s.pointer, defaultRoot: s.def, onProgress: (p) => seen.push(p.bytes + '/' + p.total) })
  assert.equal(m.moved, true)
  assert.equal(m.root, to)
  assert.deepEqual([seen[0], seen[seen.length - 1]], ['0/5010', '5010/5010'], 'progress from nothing to all of it')
  assert.equal(fs.readFileSync(lock, 'utf8'), String(process.pid), 'held while the move runs')
  r.unlock()
  assert.equal(fs.existsSync(lock), false)
})

test('a moved Corestore folder drops the copied CORESTORE device file and reopens cleanly', async (t) => {
  const Corestore = require('corestore')
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'po-datafolder-cs-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const from = path.join(base, 'old')
  const to = path.join(base, 'new')
  const storeDir = path.join(from, 'data', 'store')
  fs.mkdirSync(storeDir, { recursive: true })

  // Create a real Corestore and write a block so CORESTORE exists.
  const s1 = new Corestore(storeDir)
  const core1 = s1.get({ name: 'check' })
  await core1.ready()
  await core1.append(Buffer.from('hello'))
  const key = core1.key
  await s1.close()
  assert.equal(fs.existsSync(path.join(storeDir, 'CORESTORE')), true)

  const res = await df.moveData({ from, to })
  assert.deepEqual(res, { ok: true })
  assert.equal(fs.existsSync(path.join(to, 'data', 'store', 'CORESTORE')), false)

  // Reopen on the moved folder: Corestore writes a fresh device file and reads the block.
  const s2 = new Corestore(path.join(to, 'data', 'store'))
  const core2 = s2.get({ key })
  await core2.ready()
  assert.equal((await core2.get(0)).toString(), 'hello')
  await s2.close()
})
