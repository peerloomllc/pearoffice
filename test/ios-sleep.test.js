// An iPhone goes to sleep instead of being ended by iOS
// (src/worklet/iosSleep.js).

const test = require('node:test')
const assert = require('node:assert/strict')
const EventEmitter = require('node:events')
const { sleepWithApp } = require('../src/worklet/iosSleep')

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function setup ({ slowMs = 0, swarm } = {}) {
  const log = []
  const bare = new EventEmitter()
  bare.idle = () => log.push('idle')
  const s = swarm !== undefined ? swarm : { async suspend () { await wait(slowMs); log.push('suspend') }, async resume () { log.push('resume') } }
  sleepWithApp(bare, () => s, { closeAfterMs: 30, onShortTrip: () => log.push('short') })
  return { bare, log }
}

test('closes the connections, idles, and opens them again on return', async () => {
  const { bare, log } = setup()
  bare.emit('suspend')
  await wait(80)
  assert.deepEqual(log, ['suspend', 'idle'])
  bare.emit('resume')
  await wait(10)
  assert.deepEqual(log, ['suspend', 'idle', 'resume'])
})

test('a short trip keeps the connections and says so', async () => {
  const { bare, log } = setup()
  bare.emit('suspend')
  await wait(5)
  bare.emit('resume')
  await wait(80)
  assert.deepEqual(log, ['short'])
})

test('back while it is still closing: opens again and never idles', async () => {
  const { bare, log } = setup({ slowMs: 60 })
  bare.emit('suspend')
  await wait(50)
  bare.emit('resume')
  await wait(100)
  assert.deepEqual(log, ['suspend', 'resume'])
})

test('idles with no swarm yet, and when closing fails', async () => {
  for (const swarm of [null, { suspend: async () => { throw new Error('x') } }]) {
    const { bare, log } = setup({ swarm })
    bare.emit('suspend')
    await wait(80)
    assert.deepEqual(log, ['idle'])
  }
})
