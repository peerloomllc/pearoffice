// Keeps the sync engine (worklet.js) running. When it stops by itself it is
// started again at once; calls made meanwhile wait, and a save it was busy
// with is sent once more. After MAX_STOPS stops within WITHIN_MS it stays
// down until restart() (the Restart button, src/ui/EngineStopped.jsx).
//
// One that gives no answer for STUCK_AFTER seconds is ended and started
// again too. The file it was working on is then `stuck`: it stays closed and
// the main window says so (src/ui/StuckFile.jsx). After SLOW_AFTER seconds the
// file is written to stuck.json in the data folder, so that also happens
// when someone ends PearOffice in the meantime.
// Used like a Worklet, plus:
//
//   engine.on('state', ({ state, error, stuck }) => ...)  running, restarting or stopped
//   engine.copied        the data folder was copied from another computer
//   engine.startOver()   sets that copy aside and starts empty
//   engine.stuck         the file it could not finish, until stuckSeen()

const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { Worklet } = require('./worklet')

const MAX_STOPS = 3
const WITHIN_MS = 60000
const STUCK_AFTER = 60
const SLOW_AFTER = 10
const ASK_EVERY = 5
// Calls that may run twice with the same result: reads, and changes that set
// a value or carry a Yjs update.
const TWICE = new Set([
  'sheet:list', 'sheet:view', 'sheet:members', 'sheet:present', 'sheet:presence', 'sheet:visible',
  'file:list', 'file:visible', 'file:folders', 'file:tags', 'doc:state', 'slides:state', 'media:info',
  'doc:update', 'slides:update', 'sheet:setCell', 'sheet:setCells', 'sheet:setFormat', 'sheet:setFormatRange', 'sheet:clearRange'
])

class Engine extends EventEmitter {
  constructor (opts) {
    super()
    this._opts = opts
    this._worklet = null
    this._stops = []
    this._down = null // while not running: resolves once it is again
    this._up = null
    this.state = 'running'
    this.error = null
    this._stuckAfter = opts.stuckAfter || STUCK_AFTER
    this._mark = path.join(opts.dataDir, 'stuck.json')
    this._marked = false // for the work going on now
    this.stuck = this._readMark()
    this._watch = null
    this._quiet = 0 // seconds without a sign of life, while asked something
    this._seconds = 0
    this._signs = 0
  }

  _readMark () {
    try {
      const { sheetId } = JSON.parse(fs.readFileSync(this._mark, 'utf8'))
      return /^[A-Za-z0-9_-]{16,64}$/.test(sheetId) ? sheetId : null
    } catch { return null }
  }

  _writeMark (sheetId) {
    try {
      if (sheetId) fs.writeFileSync(this._mark, JSON.stringify({ sheetId }))
      else fs.rmSync(this._mark, { force: true })
    } catch (err) { this._opts.onLog('engine', 'stuck.json not written: ' + err.message) }
  }

  stuckSeen () {
    this.stuck = null
    this._writeMark(null)
  }

  // Once a second. Counting these instead of reading the clock leaves out the
  // time the computer sleeps.
  _look () {
    const w = this._worklet
    const up = this.state === 'running' && w.running && w.started
    const silent = up && w.waiting.size && w.signs === this._signs
    this._signs = w.signs
    this._quiet = silent ? this._quiet + 1 : 0
    if (!silent && this._marked) { this._marked = false; this._writeMark(this.stuck) }
    if (up && ++this._seconds % ASK_EVERY === 0) w.call('link:status').catch(() => {})
    if (!silent) return
    const file = [...w.waiting.values()].find(Boolean) || null
    if (this._quiet >= Math.min(SLOW_AFTER, this._stuckAfter) && file && !this._marked) { this._marked = true; this._writeMark(file) }
    if (this._quiet < this._stuckAfter) return
    this._opts.onLog('engine', 'no answer for ' + this._stuckAfter + ' s')
    this._quiet = 0
    this._marked = false
    if (file) this.stuck = file
    w.kill()
  }

  get copied () { return !!this._worklet && this._worklet.copied }

  start () {
    const w = this._worklet = new Worklet(this._opts)
    if (!this._watch) { this._watch = setInterval(() => this._look(), 1000); this._watch.unref() }
    w.on('event', (msg) => this.emit('event', msg))
    w.on('exit', ({ code, signal }) => {
      if (w !== this._worklet || w.stopping) return
      this._opts.onLog('engine', 'stopped (code=' + code + ' signal=' + signal + ')')
      const now = Date.now()
      this._stops = this._stops.filter((t) => now - t < WITHIN_MS)
      if (!w.killed) this._stops.push(now)
      if (this._stops.length >= MAX_STOPS) this._setState('stopped')
      else this._again()
    })
    return w.start()
  }

  restart () {
    this._stops = []
    return this._again()
  }

  async _again () {
    this._setState('restarting')
    const old = this._worklet
    if (old.running) await old.stop()
    const started = this.start()
    const w = this._worklet
    try {
      await started
      if (w === this._worklet) this._setState('running')
    } catch (err) {
      // When it stopped again instead, its exit was handled above.
      if (w === this._worklet && w.running) this._setState('stopped', err.message)
    }
  }

  _setState (state, error = null) {
    this.state = state
    this.error = error
    if (state !== 'running' && !this._down) this._down = new Promise((resolve) => { this._up = resolve })
    if (state === 'running' && this._down) { this._up(); this._down = null }
    this.emit('state', { state, error, stuck: this.stuck })
  }

  ready () { return this._down || this._worklet.ready() }

  async call (method, args, opts) {
    await this.ready()
    try {
      return await this._worklet.call(method, args, opts)
    } catch (err) {
      if (err.code !== 'ENGINE_EXIT' || !this._down || !TWICE.has(method) || (this.stuck && args && args.sheetId === this.stuck)) throw err
      await this.ready()
      return this._worklet.call(method, args, opts)
    }
  }

  startOver () { return this._worklet.startOver() }

  stop () {
    clearInterval(this._watch)
    return this._worklet.stop()
  }
}

module.exports = { Engine, MAX_STOPS }
