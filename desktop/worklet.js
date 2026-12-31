// Starts the Bare worklet as a child process and talks newline-delimited JSON
// over its stdin/stdout, the IPC format @peerloom/core already uses. Adapted
// from pearcircle/seeder-launcher/host/worklet.js.
//
//   const wl = new Worklet({ barePath, bundlePath, dataDir })
//   await wl.start()                     // spawns and sends init
//   await wl.call('sheet:list', {})
//   wl.on('event', ({ name, data }) => ...)
//   await wl.stop()

const { spawn } = require('node:child_process')
const { EventEmitter } = require('node:events')

// What a person sees when the worklet could not open the data folder. A lock
// error means another PearOffice process still has it open: usually an older
// copy's worklet left running (see src/worklet/bare.js).
function startError (err) {
  const msg = String(err?.message || err)
  if (/lock/i.test(msg)) {
    const e = new Error('PearOffice could not open your files because another copy of PearOffice is still using them. Quit PearOffice (from its tray icon too), or restart your computer, then open it again.')
    e.code = 'DATA_LOCKED'
    return e
  }
  // The storage refuses a copy made on another computer (src/ui/Copied.jsx).
  if (err?.code === 'DEVICE_FILE') return Object.assign(new Error('Your PearOffice data was copied from another computer.'), { code: 'COPIED' })
  return new Error('PearOffice could not start: ' + msg)
}

class Worklet extends EventEmitter {
  constructor ({ barePath, bundlePath, dataDir, onLog }) {
    super()
    this._barePath = barePath
    this._bundlePath = bundlePath
    this._dataDir = dataDir
    this._onLog = onLog || (() => {})
    this._proc = null
    this._buf = ''
    this._nextId = 1
    this._pending = new Map()
    this.waiting = new Map() // calls not answered yet, timed out or not: id -> its file, or null
    this.signs = 0 // of life: counts what it sent
    this._readyP = null
    this._initError = null
    this.stopping = false // stop() was called
    this.killed = false // kill() was
  }

  get running () { return !!this._proc }
  get copied () { return !!this._initError && this._initError.code === 'COPIED' }

  start () {
    if (this._proc) return this._readyP
    // barePath is one executable path. Never split it on spaces: Windows
    // install paths contain them.
    this._proc = spawn(this._barePath, [this._bundlePath], { stdio: ['pipe', 'pipe', 'pipe'] })
    this._proc.stdout.setEncoding('utf8') // keeps a letter cut by a chunk's edge whole
    this._proc.stdout.on('data', (chunk) => this._onStdout(chunk))
    this._proc.stderr.on('data', (chunk) => this._onLog('stderr', chunk.toString()))
    this._proc.stdin.on('error', () => {}) // it stopped: exit says so
    this._proc.on('exit', (code, signal) => {
      this._failPending(Object.assign(new Error('PearOffice had to start again before this was done. Please try it again.'), { code: 'ENGINE_EXIT' }))
      this._proc = null
      this.emit('exit', { code, signal })
    })
    this._proc.on('error', (err) => {
      this._failPending(err)
      if (this.listenerCount('error')) this.emit('error', err)
    })
    return this._init()
  }

  // Set a data folder copied from another computer aside and start empty.
  startOver () { return this._init({ startOver: true }) }

  _init (args = {}) {
    this._initError = null
    this.started = false // init is done
    this._readyP = this.call('init', { dataDir: this._dataDir, ...args }, { timeoutMs: 60000 }).then((r) => { this.started = true; return r }).catch((err) => {
      // Every later call would fail with a confusing error from deep inside
      // ("Cannot read properties of null"), so they get this one instead.
      this._initError = startError(err)
      throw this._initError
    })
    return this._readyP
  }

  // Resolves once init has finished: methods called earlier find no local
  // database yet.
  ready () {
    return (this._readyP || Promise.resolve()).catch(() => {})
  }

  call (method, args = {}, { timeoutMs = 15000 } = {}) {
    if (this._initError && method !== 'init') return Promise.reject(this._initError)
    if (!this._proc) return Promise.reject(new Error('PearOffice stopped working. Close it completely and open it again.'))
    const id = this._nextId++
    this.waiting.set(id, (args && args.sheetId) || null)
    const signs = this.signs
    return new Promise((resolve, reject) => {
      const pending = { resolve, reject, timer: null }
      const late = () => {
        // Silent since this was asked: busy with one long piece of work. It
        // answers after that, or is started again (engine.js).
        if (this.signs === signs && this.started && !this.stopping) { pending.timer = setTimeout(late, timeoutMs); return }
        this._pending.delete(id)
        reject(new Error('This took too long. Try again.'))
      }
      pending.timer = setTimeout(late, timeoutMs)
      this._pending.set(id, pending)
      this._proc.stdin.write(JSON.stringify({ id, method, args }) + '\n')
    })
  }

  _onStdout (chunk) {
    this.signs++
    this._buf += chunk
    let nl
    while ((nl = this._buf.indexOf('\n')) !== -1) {
      const line = this._buf.slice(0, nl)
      this._buf = this._buf.slice(nl + 1)
      if (!line.trim()) continue
      let msg
      try { msg = JSON.parse(line) } catch {
        this._onLog('worklet', line) // core's mark() lines and other output
        continue
      }
      if (msg.event) {
        this.emit('event', { name: msg.event, data: msg.data })
        continue
      }
      this.waiting.delete(msg.id)
      const pending = msg.id != null && this._pending.get(msg.id)
      if (!pending) { this._onLog('worklet', line); continue }
      this._pending.delete(msg.id)
      clearTimeout(pending.timer)
      if (msg.error) pending.reject(Object.assign(new Error(msg.error), { code: msg.code }))
      else pending.resolve(msg.result)
    }
  }

  _failPending (err) {
    for (const { reject, timer } of this._pending.values()) {
      clearTimeout(timer)
      reject(err)
    }
    this._pending.clear()
  }

  // For one that no longer answers: ends it at once, as a crash would.
  kill () {
    if (!this._proc) return
    this.killed = true
    this._proc.kill('SIGKILL')
  }

  // Ask the worklet to close its stores cleanly, then make sure it is gone.
  async stop () {
    const p = this._proc
    this.stopping = true
    if (!p) return
    try { await this.call('app:close', {}, { timeoutMs: 5000 }) } catch {}
    await new Promise((resolve) => {
      if (p.exitCode !== null) return resolve()
      const term = setTimeout(() => { try { p.kill('SIGTERM') } catch {} }, 1000)
      const kill = setTimeout(() => { try { p.kill('SIGKILL') } catch {} resolve() }, 3000)
      p.once('exit', () => { clearTimeout(term); clearTimeout(kill); resolve() })
    })
  }
}

module.exports = { Worklet, startError }
