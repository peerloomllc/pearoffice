// The PeerLoom blind relay, direct first (proposals/2026-10-08-blind-relay.md).

const test = require('node:test')
const assert = require('node:assert/strict')
const EventEmitter = require('node:events')
const b4a = require('b4a')
const { createRelay, relayThroughFor, RELAY_PUBLIC_KEY, PREF_KEY } = require('../src/worklet/relay')

const fakeDb = (rows = {}) => ({
  async get (k) { return k in rows ? { value: rows[k] } : null },
  async put (k, v) { rows[k] = v },
  rows
})

test('the rule: direct first, the relay only after a failed punch or a randomized NAT, never when off', () => {
  const relayKey = RELAY_PUBLIC_KEY
  assert.equal(RELAY_PUBLIC_KEY.length, 32, 'the shared suite key')
  assert.equal(relayThroughFor({ force: false, randomized: false, useRelay: true, relayKey }), null)
  assert.equal(relayThroughFor({ force: true, randomized: false, useRelay: true, relayKey }), relayKey)
  assert.equal(relayThroughFor({ force: false, randomized: true, useRelay: true, relayKey }), relayKey)
  assert.equal(relayThroughFor({ force: true, randomized: true, useRelay: false, relayKey }), null, 'switched off')
  assert.equal(relayThroughFor({ force: true, randomized: true, useRelay: true, relayKey: null }), null, 'no relay configured')
})

test('the switch: nothing relays before it is read; on by default; saved per device', async () => {
  const r = createRelay()
  assert.equal(r.swarmRelayThrough(true, null), null, 'not read yet')
  assert.equal(await r.hydrate(fakeDb()), true, 'on by default')
  assert.ok(b4a.equals(r.swarmRelayThrough(true, null), RELAY_PUBLIC_KEY))
  assert.equal(r.swarmRelayThrough(false, { dht: { randomized: false } }), null, 'direct first')
  const db = fakeDb()
  assert.equal(await r.save(db, false), false)
  assert.deepEqual(db.rows[PREF_KEY], { useRelay: false })
  assert.equal(r.swarmRelayThrough(true, null), null, 'off')
  const again = createRelay()
  assert.equal(await again.hydrate(db), false, 'read back off')
  const broken = createRelay()
  assert.equal(await broken.hydrate({ get: async () => { throw new Error('closed') } }), true, 'a failed read keeps it on')
})

test('seeder dials are direct first, per seeder', async () => {
  const calls = []
  const sockets = []
  const dht = {
    randomized: false,
    other () { return this === dht },
    connect (key, opts) { calls.push({ key: b4a.toString(key, 'hex'), relay: !!opts.relayThrough, keyPair: opts.keyPair }); const s = new EventEmitter(); sockets.push(s); return s }
  }
  const r = createRelay()
  await r.hydrate(fakeDb())
  const w = r.relayingDht(dht)
  assert.equal(w.other(), true, 'other methods still work on the real DHT')
  const a = b4a.alloc(32, 1)
  const b = b4a.alloc(32, 2)
  w.connect(a, { keyPair: 'kp' })
  assert.deepEqual(calls[0], { key: b4a.toString(a, 'hex'), relay: false, keyPair: 'kp' })
  sockets[0].emit('error', Object.assign(new Error('x'), { code: 'PEER_CONNECTION_FAILED' }))
  w.connect(a, {})
  assert.equal(calls[1].relay, false, 'a peer that was never reached stays direct')
  sockets[1].emit('error', Object.assign(new Error('x'), { code: 'HOLEPUNCH_ABORTED' }))
  w.connect(a, {})
  assert.equal(calls[2].relay, true, 'after a failed punch, through the relay')
  w.connect(b, {})
  assert.equal(calls[3].relay, false, 'another seeder is still direct')
  const { lastDirectFailure, ...counts } = w.relayStats
  assert.deepEqual(counts, { direct: 3, relayed: 1, punchFailures: 1 })
  assert.equal(lastDirectFailure.code, 'HOLEPUNCH_ABORTED')
  await r.save(fakeDb(), false)
  w.connect(a, {})
  assert.equal(calls[4].relay, false, 'switched off: never')
  dht.randomized = true
  await r.save(fakeDb(), true)
  w.connect(b, {})
  assert.equal(calls[5].relay, true, 'a randomized NAT relays from the start')
})

// Hyperswarm only relays after three punch codes, and hyperdht ends a direct
// dial in many more ways. Any dial that never opened now switches the peer
// (same fix as PearList #272).
function fakeDht () {
  const calls = []
  const dht = new EventEmitter()
  dht.randomized = false
  dht.connect = (key, opts) => { const s = new EventEmitter(); calls.push({ opts, s }); return s }
  return { dht, calls }
}
const KEY = b4a.alloc(32, 7)

test('any failed direct dial switches that peer to the relay', async () => {
  for (const code of ['HOLEPUNCH_PROBE_TIMEOUT', 'CANNOT_HOLEPUNCH', 'REMOTE_NOT_HOLEPUNCHING', 'REMOTE_ABORTED', 'REQUEST_TIMEOUT', 'HANDSHAKE_UNFINISHED', undefined]) {
    const { dht, calls } = fakeDht()
    const r = createRelay()
    await r.hydrate(fakeDb())
    const w = r.relayingDht(dht)
    w.connect(KEY, {})
    calls[0].s.emit('error', Object.assign(new Error('x'), code ? { code } : {}))
    w.connect(KEY, {})
    assert.deepEqual(calls[1].opts, { relayThrough: RELAY_PUBLIC_KEY }, String(code))
    assert.equal(w.relayStats.lastDirectFailure.code, code || 'UNKNOWN')
    assert.equal(typeof w.relayStats.lastDirectFailure.at, 'number')
    assert.equal(w.relayStats.relayed, 1)
    assert.equal(w.relayStats.punchFailures, 1)
  }
})

test('a peer that was never reached, or a dial that opened, does not switch', async () => {
  const { NOT_A_PATH_FAILURE } = require('../src/worklet/relay')
  for (const code of NOT_A_PATH_FAILURE) {
    const { dht, calls } = fakeDht()
    const r = createRelay()
    await r.hydrate(fakeDb())
    const w = r.relayingDht(dht)
    w.connect(KEY, {})
    calls[0].s.emit('error', Object.assign(new Error('x'), { code }))
    w.connect(KEY, {})
    assert.deepEqual(calls[1].opts, {}, code)
    assert.equal(w.relayStats.lastDirectFailure, null)
  }
  const { dht, calls } = fakeDht()
  const r = createRelay()
  await r.hydrate(fakeDb())
  const w = r.relayingDht(dht)
  w.connect(KEY, {})
  calls[0].s.emit('open')
  calls[0].s.emit('error', Object.assign(new Error('x'), { code: 'ETIMEDOUT' }))
  w.connect(KEY, {})
  assert.deepEqual(calls[1].opts, {}, 'opened, then dropped: the path was fine')
})

test('a failed relayed dial does not count; Hyperswarm\'s own relay dials do', async () => {
  const { dht, calls } = fakeDht()
  const r = createRelay()
  await r.hydrate(fakeDb())
  const w = r.relayingDht(dht)
  w.connect(KEY, { relayThrough: RELAY_PUBLIC_KEY })
  calls[0].s.emit('error', Object.assign(new Error('x'), { code: 'CANNOT_HOLEPUNCH' }))
  assert.equal(w.relayStats.relayed, 1, 'Hyperswarm asked the relay')
  assert.equal(w.relayStats.lastDirectFailure, null, 'not a direct dial')
  w.connect(KEY, {})
  assert.deepEqual(calls[1].opts, {}, 'still direct first')
})

test('after a network change, a switched peer goes direct first again', async () => {
  const { dht, calls } = fakeDht()
  const r = createRelay()
  await r.hydrate(fakeDb())
  const w = r.relayingDht(dht)
  w.connect(KEY, {})
  calls[0].s.emit('error', Object.assign(new Error('x'), { code: 'CANNOT_HOLEPUNCH' }))
  dht.emit('network-change')
  w.connect(KEY, {})
  assert.deepEqual(calls[1].opts, {})
})

test('the switch still wins: off never relays, whatever failed', async () => {
  const { dht, calls } = fakeDht()
  const r = createRelay()
  await r.save(fakeDb(), false)
  const w = r.relayingDht(dht)
  w.connect(KEY, {})
  calls[0].s.emit('error', Object.assign(new Error('x'), { code: 'CANNOT_HOLEPUNCH' }))
  w.connect(KEY, {})
  assert.deepEqual(calls[1].opts, {})
})
