// Keeps the sync engine (worklet.js) running. When it stops by itself it is
// started again at once; calls made meanwhile wait, and a save it was busy
// with is sent once more. After MAX_STOPS stops within WITHIN_MS it stays
// down until restart() (the Restart button, src/ui/EngineStopped.jsx).
// Used like a Worklet, plus:
//
//   engine.on('state', ({ state, error }) => ...)  running, restarting or stopped
//   engine.copied        the data folder was copied from another computer
//   engine.startOver()   sets that copy aside and starts empty

const { EventEmitter } = require('node:events')
const { Worklet } = require('./worklet')

const MAX_STOPS = 3
const WITHIN_MS = 60000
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
  }

  get copied () { return !!this._worklet && this._worklet.copied }

  start () {
    const w = this._worklet = new Worklet(this._opts)
    w.on('event', (msg) => this.emit('event', msg))
    w.on('exit', ({ code, signal }) => {
      if (w !== this._worklet || w.stopping) return
      this._opts.onLog('engine', 'stopped (code=' + code + ' signal=' + signal + ')')
      const now = Date.now()
      this._stops = this._stops.filter((t) => now - t < WITHIN_MS).concat(now)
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
    this.emit('state', { state, error })
  }

  ready () { return this._down || this._worklet.ready() }

  async call (method, args, opts) {
    await this.ready()
    try {
      return await this._worklet.call(method, args, opts)
    } catch (err) {
      if (err.code !== 'ENGINE_EXIT' || !this._down || !TWICE.has(method)) throw err
      await this.ready()
      return this._worklet.call(method, args, opts)
    }
  }

  startOver () { return this._worklet.startOver() }

  stop () { return this._worklet.stop() }
}

module.exports = { Engine, MAX_STOPS }
