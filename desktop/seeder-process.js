// The local blind seeder, run as its own Bare process (never inside the
// member worklet: it must not see sheet keys). Talks newline JSON over stdio
// to src/seeder/bare.js --ipc.

const { spawn } = require('node:child_process')
const { EventEmitter } = require('node:events')

const STOPPED = 'The seeder on this computer stopped. Turn it off and on again.'
const COPIED = 'The seeder data on this computer was copied from another computer. Start over from the copied-data screen or remove the seeder folder to run a new one.'

class SeederProcess extends EventEmitter {
  constructor ({ barePath, bundlePath, dataDir, onLog }) {
    super()
    this._args = [bundlePath, '--data', dataDir, '--ipc']
    this._barePath = barePath
    this._onLog = onLog || (() => {})
    this._proc = null
    this._buf = ''
    this._next = 1
    this._pending = new Map()
    this.seederKey = null
    this.copied = false
  }

  start () {
    if (this._proc) return this._ready
    this.copied = false
    this._proc = spawn(this._barePath, this._args, { stdio: ['pipe', 'pipe', 'pipe'] })
    this._ready = new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(t)
        this.off('ready', onReady)
        this.off('startError', onStartError)
      }
      const onReady = (d) => { cleanup(); this.seederKey = d.seederKey; resolve(d) }
      const onStartError = (d) => {
        cleanup()
        if (d && d.code === 'DEVICE_FILE') {
          this.copied = true
          reject(Object.assign(new Error(COPIED), { code: 'COPIED' }))
        } else {
          reject(new Error(STOPPED))
        }
      }
      const t = setTimeout(() => { cleanup(); reject(new Error('The seeder on this computer did not start. Turn it off and on again.')) }, 60000)
      this.once('ready', onReady)
      this.once('startError', onStartError)
      this._proc.once('exit', () => {
        cleanup()
        reject(this.copied ? Object.assign(new Error(COPIED), { code: 'COPIED' }) : new Error(STOPPED))
      })
      this._proc.once('error', (err) => { cleanup(); reject(err) })
    })
    this._proc.stdout.setEncoding('utf8') // keeps a letter cut by a chunk's edge whole
    this._proc.stdout.on('data', (chunk) => this._onStdout(chunk))
    this._proc.stderr.on('data', (chunk) => this._onLog('seeder', chunk.toString().trimEnd()))
    this._proc.on('error', (err) => {
      for (const p of this._pending.values()) p.reject(err)
      this._pending.clear()
      this._proc = null
      if (this.listenerCount('error')) this.emit('error', err)
    })
    this._proc.on('exit', (code) => {
      for (const p of this._pending.values()) p.reject(new Error(STOPPED))
      this._pending.clear()
      this._proc = null
      this.emit('exit', code)
    })
    return this._ready
  }

  get running () { return !!this._proc }

  call (method, args = {}) {
    if (!this._proc) return Promise.reject(new Error(STOPPED))
    const id = this._next++
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject })
      this._proc.stdin.write(JSON.stringify({ id, method, args }) + '\n')
    })
  }

  _onStdout (chunk) {
    this._buf += chunk
    let nl
    while ((nl = this._buf.indexOf('\n')) !== -1) {
      const line = this._buf.slice(0, nl)
      this._buf = this._buf.slice(nl + 1)
      let msg
      try { msg = JSON.parse(line) } catch { this._onLog('seeder', line); continue }
      if (msg.event === 'log') { this._onLog('seeder', msg.data); continue }
      if (msg.event) { this.emit(msg.event, msg.data); continue }
      const p = this._pending.get(msg.id)
      if (!p) continue
      this._pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error)); else p.resolve(msg.result)
    }
  }

  // Closing stdin asks the seeder to close its stores and exit.
  async stop () {
    const p = this._proc
    if (!p) return
    p.stdin.end()
    await new Promise((resolve) => {
      const t = setTimeout(() => { try { p.kill('SIGKILL') } catch {} resolve() }, 5000)
      p.once('exit', () => { clearTimeout(t); resolve() })
    })
  }
}

module.exports = { SeederProcess }
