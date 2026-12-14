// Where an installed copy keeps its data (proposals/2026-12-01-data-folder.md).
// Windows only. The choice lives in one small pointer file at a fixed place,
// %APPDATA%\pearoffice-desktop\data-location.json:
//   { "path": "<folder>" }                       use that folder
//   { "path": "<new>", "moveFrom": "<old>" }     move there on this start
// With no pointer the data stays in Electron's default userData folder.
//
// The move runs at start, before the worklet opens anything (desktop/moving.js
// shows a window while it runs, then starts PearOffice again): copy every
// file, check every size, and only then remove the old folder. A failed
// move removes the half-made copy and goes back to the old folder. A chosen
// folder that is missing at start (a drive unplugged) is reported, never
// replaced by an empty one: an empty folder would mean a new identity.
const fs = require('fs')
const path = require('path')

const POINTER_NAME = 'data-location.json'

function pointerPath (appData) {
  return path.join(appData, 'pearoffice-desktop', POINTER_NAME)
}

function readPointer (file) {
  try {
    // A byte-order mark (Notepad, PowerShell) is not part of the JSON.
    const p = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    return p && typeof p.path === 'string' && p.path ? p : null
  } catch { return null }
}

function writePointer (file, pointer) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(pointer, null, 2))
  fs.renameSync(tmp, file)
}

function clearPointer (file) {
  fs.rmSync(file, { force: true })
}

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

// Every file under dir as relative path -> size, leaving out `skip` (absolute paths).
function filesIn (dir, skip = []) {
  const out = new Map()
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (skip.some((s) => same(s, p))) continue
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) out.set(path.relative(dir, p), fs.statSync(p).size)
    }
  }
  walk(dir)
  return out
}

function sizeOf (dir, skip = []) {
  let n = 0
  for (const size of filesIn(dir, skip).values()) n += size
  return n
}

// Copy every file under from into to, leaving out `skip` (absolute paths),
// never over an existing file. One file at a time: on Windows, Electron 44's
// fs.cpSync ended the process outright (no exception, no error dialog) partway
// through this copy, so a moved PearOffice never opened. Asynchronous, so the
// moving window keeps drawing; onFile(size) after each file.
async function copyTree (from, to, skip = [], onFile = () => {}) {
  await fs.promises.mkdir(to, { recursive: true })
  for (const e of await fs.promises.readdir(from, { withFileTypes: true })) {
    const src = path.join(from, e.name)
    if (skip.some((s) => same(s, src))) continue
    const dest = path.join(to, e.name)
    if (e.isDirectory()) await copyTree(src, dest, skip, onFile)
    else if (e.isFile()) {
      await fs.promises.copyFile(src, dest, fs.constants.COPYFILE_EXCL)
      onFile((await fs.promises.stat(dest)).size)
    }
  }
}

// Empty or missing, ignoring the pointer file (the default folder holds it).
function usable (dir) {
  if (!fs.existsSync(dir)) return true
  if (!fs.statSync(dir).isDirectory()) return false
  return fs.readdirSync(dir).every((n) => n === POINTER_NAME)
}

// Copy from -> to, check every file, then remove from (all but `keep`).
// onProgress({ bytes, total }) as files are copied.
async function moveData ({ from, to, keep = [], onProgress = () => {} }) {
  if (!fs.existsSync(from)) return { ok: false, error: 'The old data folder is gone: ' + from }
  if (!usable(to)) return { ok: false, error: 'The new folder is not empty: ' + to }
  const made = !fs.existsSync(to)
  try {
    const want = filesIn(from, keep)
    let total = 0
    for (const size of want.values()) total += size
    let bytes = 0
    onProgress({ bytes, total })
    await copyTree(from, to, keep, (size) => { bytes += size; onProgress({ bytes, total }) })
    const got = filesIn(to, keep.map((k) => path.join(to, path.relative(from, k))))
    for (const [rel, size] of want) {
      if (got.get(rel) !== size) throw new Error('Copying ' + rel + ' did not work')
    }
    // Corestore's device file (store/CORESTORE) records where the store was
    // made, and a copy fails to open with "was moved unsafely". The old
    // folder goes next, so the copy is the only one: drop the file and
    // Corestore writes a new one on open.
    for (const rel of got.keys()) {
      if (path.basename(rel) === 'CORESTORE') await fs.promises.rm(path.join(to, rel), { force: true })
    }
  } catch (err) {
    // Take away only what this move put there.
    try {
      if (made) await fs.promises.rm(to, { recursive: true, force: true })
      else for (const n of fs.readdirSync(to)) if (n !== POINTER_NAME) await fs.promises.rm(path.join(to, n), { recursive: true, force: true })
    } catch {}
    return { ok: false, error: err.message }
  }
  // The copy is complete: now the old folder can go.
  try {
    if (keep.length) {
      for (const n of fs.readdirSync(from)) {
        const p = path.join(from, n)
        if (!keep.some((k) => same(k, p))) await fs.promises.rm(p, { recursive: true, force: true })
      }
    } else {
      await fs.promises.rm(from, { recursive: true, force: true })
    }
  } catch (err) {
    return { ok: true, leftover: err.message }
  }
  return { ok: true }
}

// One start moves at a time. A second launch during a long move would find
// the new folder half full, call the move failed, point back at the old
// folder and open it while the first deletes it. The lock is a file holding
// the mover's process id, beside the pointer's folder (never inside a data
// folder, so a move does not copy or delete it). A lock whose process is gone
// (a crash mid-move) is taken over.
function moveLockPath (pointerFile) {
  return path.join(path.dirname(path.dirname(pointerFile)), 'pearoffice-data-move.lock')
}

function alive (pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (err) { return err.code === 'EPERM' }
}

// True when this process now holds the lock (or no lock can be made there,
// as before the lock existed).
function takeMoveLock (file, pid = process.pid) {
  for (let i = 0; i < 2; i++) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, String(pid), { flag: 'wx' })
      return true
    } catch (err) {
      if (err.code !== 'EEXIST') return true
    }
    let owner = NaN
    try { owner = Number(fs.readFileSync(file, 'utf8').trim()) } catch {}
    if (owner === pid) return true
    if (alive(owner)) return false
    try { fs.rmSync(file, { force: true }) } catch {}
  }
  return false
}

function releaseMoveLock (file, pid = process.pid) {
  try { if (Number(fs.readFileSync(file, 'utf8').trim()) === pid) fs.rmSync(file, { force: true }) } catch {}
}

function sleep (ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

// Which folder to use on this start. Returns { root, missing?, waited? }, or
// { pending, unlock } when a move is waiting and this start holds the move
// lock: it runs the move (finishMove), then calls unlock() and starts again.
// A start that finds another moving waits for it, then reads the pointer
// again.
function resolveDataRoot ({ pointerFile, defaultRoot, wait = sleep }) {
  const p = readPointer(pointerFile)
  if (!p) return { root: defaultRoot }
  if (p.moveFrom) {
    const lock = moveLockPath(pointerFile)
    if (!takeMoveLock(lock)) {
      while (!takeMoveLock(lock)) wait(250)
      releaseMoveLock(lock)
      return { ...resolveDataRoot({ pointerFile, defaultRoot, wait }), waited: true }
    }
    const unlock = () => releaseMoveLock(lock)
    // Another start may have finished the move while this one waited.
    const now = readPointer(pointerFile)
    if (!now || !now.moveFrom) { unlock(); return resolveDataRoot({ pointerFile, defaultRoot, wait }) }
    return { pending: now, unlock }
  }
  if (!fs.existsSync(p.path)) return { root: defaultRoot, missing: p.path }
  return { root: p.path }
}

// Run a waiting move and set the pointer by how it went. Returns { root,
// moved } or { root, moveError }.
async function finishMove (p, { pointerFile, defaultRoot, onProgress }) {
  const keep = same(p.moveFrom, defaultRoot) ? [pointerFile] : []
  const r = await moveData({ from: p.moveFrom, to: p.path, keep, onProgress })
  if (r.ok) {
    if (same(p.path, defaultRoot)) clearPointer(pointerFile)
    else writePointer(pointerFile, { path: p.path })
    return { root: p.path, moved: true }
  }
  if (same(p.moveFrom, defaultRoot)) clearPointer(pointerFile)
  else writePointer(pointerFile, { path: p.moveFrom })
  return { root: p.moveFrom, moveError: r.error }
}

// Point every folder Electron writes to inside root. Call before app is ready.
function useDataRoot (app, root) {
  for (const [name, sub] of [['userData', ''], ['sessionData', ''], ['crashDumps', 'Crashpad'], ['logs', 'logs'], ['temp', 'temp']]) {
    const dir = sub ? path.join(root, sub) : root
    fs.mkdirSync(dir, { recursive: true })
    app.setPath(name, dir)
  }
}

module.exports = { POINTER_NAME, pointerPath, moveLockPath, takeMoveLock, releaseMoveLock, readPointer, writePointer, clearPointer, moveData, resolveDataRoot, finishMove, useDataRoot, sizeOf, usable, same }
