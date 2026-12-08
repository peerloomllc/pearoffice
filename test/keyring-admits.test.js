// Requests to be let into a file, kept in the keyring
// (proposals/2026-12-08-edit-access-via-seeder.md, pearoffice #334).

const test = require('node:test')
const assert = require('node:assert/strict')
const b4a = require('b4a')
const sodium = require('sodium-universal')
const { clean, merge, admits, empty, MAX_ADMITS, TOMBSTONE_MS } = require('../src/worklet/keyring')
const { deviceProof } = require('../src/worklet/membership')

const hex = (buf) => b4a.toString(buf, 'hex')
const id = (c) => c.repeat(43)
const NOW = 1_800_000_000_000
const identity = (() => {
  const publicKey = b4a.alloc(32)
  const secretKey = b4a.alloc(64)
  sodium.crypto_sign_keypair(publicKey, secretKey)
  return { publicKey, secretKey }
})()
const wk = (c) => c.repeat(64)
const file = (c) => ({ at: NOW, entry: { sheetId: id(c), groupKey: 'a'.repeat(64), encryptionKey: 'b'.repeat(64), bootstrap: 'c'.repeat(64), name: 'File ' + c, kind: 'sheet' } })
const request = (c, w, at = NOW) => ({ [id(c) + ':' + w]: { at, proof: deviceProof({ sheetId: id(c), identity, writerKey: w }) } })
const ring = (over) => ({ ...empty(), files: { [id('A')]: file('A'), [id('B')]: file('B') }, ...over })

test('#334: a well-formed request is kept and listed', () => {
  const k = clean(ring({ admits: request('A', wk('1')) }))
  assert.deepEqual(admits(k).map((r) => [r.sheetId, r.writerKey]), [[id('A'), wk('1')]])
  assert.equal(admits(k)[0].proof.identity, hex(identity.publicKey))
})

test('#334: malformed requests are dropped', () => {
  const good = request('A', wk('1'))[id('A') + ':' + wk('1')]
  const k = clean(ring({
    admits: {
      [id('A') + ':' + wk('2')]: good, // key and proof name different devices
      [id('B') + ':' + wk('1')]: good, // proof for another file
      ['nonsense:' + wk('1')]: good,
      [id('A') + ':' + wk('3')]: { at: NOW, proof: { ...deviceProof({ sheetId: id('A'), identity, writerKey: wk('3') }), purpose: 'other' } },
      [id('A') + ':' + wk('4')]: { at: NOW, proof: { ...deviceProof({ sheetId: id('A'), identity, writerKey: wk('4') }), pad: 'x'.repeat(2000) } },
      [id('A') + ':' + wk('5')]: { at: -1, proof: deviceProof({ sheetId: id('A'), identity, writerKey: wk('5') }) }
    }
  }))
  assert.deepEqual(k.admits, {})
})

test('#334: merging keeps the later item, a done mark wins, lapsed and orphaned requests go', () => {
  const key = id('A') + ':' + wk('1')
  const live = ring({ admits: request('A', wk('1')) })
  const done = ring({ admits: { [key]: { at: NOW + 1, removed: true } } })
  assert.equal(merge(live, done, NOW).admits[key].removed, true)
  assert.deepEqual(merge(done, live, NOW), merge(live, done, NOW), 'the same either way')
  assert.deepEqual(admits(merge(live, done, NOW)), [])

  const old = ring({ admits: request('A', wk('1'), NOW - TOMBSTONE_MS - 1) })
  assert.deepEqual(merge(old, empty(), NOW).admits, {}, 'a request lapses after 30 days')

  const gone = ring({ files: { [id('B')]: file('B') }, admits: request('A', wk('1')) })
  assert.deepEqual(merge(gone, empty(), NOW).admits, {}, 'a request for a file not listed is dropped')
})

test('#334: at most MAX_ADMITS requests, the newest kept', () => {
  const many = {}
  for (let i = 0; i < MAX_ADMITS + 10; i++) Object.assign(many, request('A', i.toString(16).padStart(64, '0'), NOW + i))
  const k = merge(ring({ admits: many }), empty(), NOW)
  assert.equal(Object.keys(k.admits).length, MAX_ADMITS)
  assert.ok(!k.admits[id('A') + ':' + '0'.repeat(64)], 'the oldest went')
})
