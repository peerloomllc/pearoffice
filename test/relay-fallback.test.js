// Two devices that cannot open a direct path must fall back to the relay.
// PearList's field reports (2026-10-15 and 2026-12-04): an Android and an
// iPhone, both on mobile data with Connect anywhere on, never synced until
// both were put on one wifi.
//
// Runs two real Hyperswarms on a local DHT testnet with a real blind relay.
// Every direct dial is made to fail with one code. Hyperswarm relays only
// after a few (src/worklet/relay.js HYPERSWARM_PUNCH_FAILED), so after
// HOLEPUNCH_PROBE_TIMEOUT or REQUEST_TIMEOUT it keeps dialling direct on its
// own; those two fail without the fix. CANNOT_HOLEPUNCH is on Hyperswarm 4.17's
// list and stays here so it keeps working if that changes. The swarm's DHT is wrapped the way
// engine.js createSwarm does, with relayingDht.
//
// What this proves is that the next dial ASKS for the relay. On a localhost
// testnet a dial that asks for the relay may still reach the other side
// directly. Whether the relay carries the data on real mobile networks is
// hyperdht's job and needs two phones on mobile data.

const test = require('node:test')
const assert = require('node:assert/strict')
const b4a = require('b4a')
const DHT = require('hyperdht')
const Hyperswarm = require('hyperswarm')
const BlindRelay = require('blind-relay')
const createTestnet = require('@hyperswarm/testnet')
const { createRelay } = require('../src/worklet/relay')

// A dial that asks for a relay nobody serves fails outright, so the testnet
// gets a real one.
async function startRelayNode (bootstrap) {
  const dht = new DHT({ bootstrap })
  const server = new BlindRelay.Server({ createStream: (opts) => dht.createRawStream({ ...opts, framed: true }) })
  const listener = dht.createServer((socket) => {
    server.accept(socket, { id: socket.remotePublicKey }).on('error', () => {})
  })
  await listener.listen()
  return { key: listener.publicKey, close: async () => { await listener.close(); await dht.destroy() } }
}

// Every dial that does not ask for the relay fails with `code`. Counts the
// dials that did ask.
function directDialsFail (dht, relayKey, counts, code) {
  function connect (key, opts = {}) {
    const socket = dht.connect(key, opts)
    if (opts.relayThrough && b4a.equals(opts.relayThrough, relayKey)) counts.relayed++
    else queueMicrotask(() => socket.destroy(Object.assign(new Error('simulated'), { code })))
    return socket
  }
  return new Proxy(dht, {
    get (target, prop) {
      if (prop === 'connect') return connect
      const v = Reflect.get(target, prop, target)
      return typeof v === 'function' ? v.bind(target) : v
    }
  })
}

async function device ({ bootstrap, relayKey, counts, code }) {
  const relay = createRelay({ relayKey })
  await relay.hydrate({ get: async () => null })
  const swarm = new Hyperswarm({ bootstrap, relayThrough: relay.swarmRelayThrough })
  swarm.dht = relay.relayingDht(directDialsFail(swarm.dht, relayKey, counts, code))
  swarm.on('connection', (conn) => conn.on('error', () => {}))
  return swarm
}

async function tryToConnect (ms, code) {
  const testnet = await createTestnet(3)
  const node = await startRelayNode(testnet.bootstrap)
  const counts = { relayed: 0 }
  const a = await device({ bootstrap: testnet.bootstrap, relayKey: node.key, counts, code })
  const b = await device({ bootstrap: testnet.bootstrap, relayKey: node.key, counts, code })
  try {
    const topic = b4a.alloc(32, 9)
    const connected = new Promise((resolve) => a.once('connection', () => resolve(true)))
    await a.join(topic, { server: true, client: true }).flushed()
    b.join(topic, { server: true, client: true })
    let timer
    const timedOut = new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms) })
    const ok = await Promise.race([connected, timedOut])
    clearTimeout(timer)
    return { ok, relayed: counts.relayed }
  } finally {
    await a.destroy()
    await b.destroy()
    await node.close()
    await testnet.destroy()
  }
}

for (const code of ['HOLEPUNCH_PROBE_TIMEOUT', 'REQUEST_TIMEOUT', 'CANNOT_HOLEPUNCH']) {
  test(`every direct dial fails with ${code}: the next dial asks the relay and the devices connect`, { timeout: 60000 }, async () => {
    const { ok, relayed } = await tryToConnect(20000, code)
    assert.ok(relayed > 0, 'asked the relay')
    assert.equal(ok, true, 'connected')
  })
}
