// The keyring: an encrypted list of a person's files, kept by their seeders,
// so the recovery phrase brings files back (proposals/2026-10-07-phrase-recovers-files.md).
//
// Everything is derived from the identity seed with a keyed BLAKE2b, one
// purpose string each:
//
//   locator   the keyring's address at a seeder
//   topic     where a restoring device finds seeders that hold it (from the locator)
//   sign key  Ed25519, signs each version
//   box key   XChaCha20-Poly1305, encrypts it
//
// A keyring, before encryption:
//
//   { v: 1, files: { <sheetId>: item }, seeders: { <seederKey>: item },
//     folders: { <folderId>: record }, places: { <sheetId>: record },
//     tags: { <tagId>: record }, tagged: { <sheetId>:<tagId>: record } }
//   item  { at, entry } for a file, { at } for a seeder, { at, removed: true } when gone
//
// `folders` and `places` are folders.js records (proposals/2026-10-10-folders.md),
// merged the same way. A place for a file the keyring no longer lists is
// dropped. Older builds drop both sections when they write. `tags` and
// `tagged` are tags.js records (proposals/2026-10-28-file-tags.md), the same
// way: tagged records for files the keyring does not list are dropped.
//
// `admits` holds requests from your devices to be let into a file they
// cannot edit yet (proposals/2026-12-08-edit-access-via-seeder.md, pearoffice
// #334): `<sheetId>:<writerKey>` -> { at, proof } or { at, removed: true }.
// The proof is the device proof the join channel carries (membership.js
// deviceProof); a device that can edit the file checks it and appends
// `admit` as it would for one heard live. Merged like files; a live request
// lapses after 30 days, one for a file the keyring no longer lists is
// dropped, and at most MAX_ADMITS are kept. Older builds drop the section.
//
// A file entry is the own-devices entry (ownDevices.js cleanEntry) plus an
// optional role. Merging keeps, per id, the item with the later `at`;
// removals are kept for 30 days so a slower device does not add the file
// back, then dropped.
//
// A sealed version, as a seeder stores it:
//
//   { locator, seq, nonce, ciphertext, signKey, sig }   keys hex, bytes base64
//
// The signature covers the locator, seq, nonce and ciphertext. The locator
// is also the AEAD's additional data, so a ciphertext cannot be moved to
// another address.

const b4a = require('b4a')
const sodium = require('sodium-universal')
const { cleanEntry } = require('./ownDevices')
const { cleanFolders, cleanPlaces, mergeRecords } = require('./folders')
const { cleanTags, cleanTaggedAll, mergeTags, mergeTagged } = require('./tags')
const { cleanRemovedDevices, mergeRemovedDevices } = require('./devices')
const { hash, signed, checkSealed, topicOf, signClaim, MAX_BYTES } = require('../seeder/keyringRecord')

const NS = {
  locator: 'pearoffice/keyring/locator/1',
  sign: 'pearoffice/keyring/sign/1',
  box: 'pearoffice/keyring/box/1'
}
const MAX_FILES = 5000
const MAX_SEEDERS = 32
const MAX_DEVICES = 32
const MAX_ADMITS = 200
const MAX_PROOF_BYTES = 1024
const DEVICE_PURPOSE = require('./membership').P.device
const TOMBSTONE_MS = 30 * 24 * 60 * 60 * 1000
const ROLES = ['owner', 'editor', 'viewer']
const KEY = /^[0-9a-f]{64}$/
const ID = /^[A-Za-z0-9_-]{43}$/

const hex = (buf) => b4a.toString(buf, 'hex')

// seed: the 32-byte identity seed.
function deriveKeys (seed) {
  if (!b4a.isBuffer(seed) || seed.length !== 32) throw new Error('seed must be 32 bytes')
  const locator = hash(seed, NS.locator)
  const signKeyPair = { publicKey: b4a.alloc(sodium.crypto_sign_PUBLICKEYBYTES), secretKey: b4a.alloc(sodium.crypto_sign_SECRETKEYBYTES) }
  sodium.crypto_sign_seed_keypair(signKeyPair.publicKey, signKeyPair.secretKey, hash(seed, NS.sign))
  return { locator, topic: topicOf(locator), signKeyPair, boxKey: hash(seed, NS.box) }
}

function empty () {
  return { v: 1, files: {}, seeders: {}, folders: {}, places: {}, tags: {}, tagged: {}, devices: {}, removedDevices: {}, admits: {} }
}

function seal (keyring, keys, seq) {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new Error('seq must be a positive integer')
  const plain = b4a.from(JSON.stringify(clean(keyring)))
  const nonce = b4a.alloc(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
  sodium.randombytes_buf(nonce)
  const ciphertext = b4a.alloc(plain.length + sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES)
  sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(ciphertext, plain, keys.locator, null, nonce, keys.boxKey)
  if (ciphertext.length > MAX_BYTES) throw new Error('The file list is too large to back up')
  const sig = b4a.alloc(sodium.crypto_sign_BYTES)
  sodium.crypto_sign_detached(sig, signed(keys.locator, seq, nonce, ciphertext), keys.signKeyPair.secretKey)
  return {
    locator: hex(keys.locator),
    seq,
    nonce: b4a.toString(nonce, 'base64'),
    ciphertext: b4a.toString(ciphertext, 'base64'),
    signKey: hex(keys.signKeyPair.publicKey),
    sig: hex(sig)
  }
}

// The keyring in a sealed version, or null when it is not ours, does not
// check out or does not decrypt.
function open (rec, keys) {
  const bytes = checkSealed(rec)
  if (!bytes) return null
  if (!b4a.equals(bytes.locator, keys.locator) || !b4a.equals(bytes.signKey, keys.signKeyPair.publicKey)) return null
  const plain = b4a.alloc(bytes.ciphertext.length - sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES)
  try {
    sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(plain, null, bytes.ciphertext, keys.locator, bytes.nonce, keys.boxKey)
  } catch { return null }
  let parsed
  try { parsed = JSON.parse(b4a.toString(plain)) } catch { return null }
  return clean(parsed)
}

function cleanItem (item, isFile) {
  if (!item || typeof item !== 'object' || !Number.isSafeInteger(item.at) || item.at < 0) return null
  if (item.removed === true) return { at: item.at, removed: true }
  if (!isFile) return { at: item.at }
  const entry = cleanEntry(item.entry)
  if (!entry) return null
  if (ROLES.includes(item.entry.role)) entry.role = item.entry.role
  return { at: item.at, entry }
}

// A request's shape only; the signature is checked by the device that acts
// on it (join.js admitDevice), as for one heard on the join channel.
function cleanAdmit (key, item) {
  if (!item || typeof item !== 'object' || !Number.isSafeInteger(item.at) || item.at < 0) return null
  if (item.removed === true) return { at: item.at, removed: true }
  const [sheetId, writerKey] = key.split(':')
  const p = item.proof
  if (!p || typeof p !== 'object' || p.purpose !== DEVICE_PURPOSE || p.sheetId !== sheetId || p.writerKey !== writerKey) return null
  if (!KEY.test(p.identity || '') || typeof p.sig !== 'string') return null
  if (JSON.stringify(p).length > MAX_PROOF_BYTES) return null
  return { at: item.at, proof: p }
}

// The newest MAX_ADMITS, so a flood cannot push the keyring past MAX_BYTES.
function capAdmits (admits) {
  const keys = Object.keys(admits)
  if (keys.length <= MAX_ADMITS) return admits
  const out = {}
  for (const k of keys.sort((x, y) => admits[y].at - admits[x].at || (x < y ? -1 : 1)).slice(0, MAX_ADMITS)) out[k] = admits[k]
  return out
}

function capDevices (devices) {
  const keys = Object.keys(devices)
  if (keys.length <= MAX_DEVICES) return devices
  const out = {}
  for (const k of keys.sort((x, y) => devices[y].at - devices[x].at || (x < y ? -1 : 1)).slice(0, MAX_DEVICES)) out[k] = devices[k]
  return out
}

function cleanDevices (raw, removedDevices = {}) {
  if (!raw || typeof raw !== 'object') return {}
  const out = {}
  for (const [key, item] of Object.entries(raw)) {
    if (!KEY.test(key)) continue
    if (removedDevices[key] && removedDevices[key].removed) continue
    if (!item || typeof item !== 'object' || !Number.isSafeInteger(item.at) || item.at < 0) continue
    out[key] = { at: item.at, v: 1 }
  }
  return capDevices(out)
}

function mergeDevices (a, b, removedDevices = {}) {
  const out = {}
  for (const src of [a || {}, b || {}]) {
    for (const [k, v] of Object.entries(src)) {
      if (!KEY.test(k) || (removedDevices[k] && removedDevices[k].removed)) continue
      if (!v || typeof v !== 'object' || !Number.isSafeInteger(v.at) || v.at < 0) continue
      if (!out[k] || v.at > out[k].at) out[k] = { at: v.at, v: 1 }
    }
  }
  return capDevices(out)
}

const ADMIT_KEY = /^[A-Za-z0-9_-]{43}:[0-9a-f]{64}$/

// Drops anything malformed, so a damaged or hostile keyring cannot carry
// bad keys into the restore.
function clean (k) {
  const out = empty()
  if (!k || typeof k !== 'object' || k.v !== 1) return out
  let n = 0
  for (const [id, item] of Object.entries(k.files || {})) {
    if (!ID.test(id) || n >= MAX_FILES) continue
    const c = cleanItem(item, true)
    if (c && (c.removed || c.entry.sheetId === id)) { out.files[id] = c; n++ }
  }
  n = 0
  for (const [key, item] of Object.entries(k.seeders || {})) {
    if (!KEY.test(key) || n >= MAX_SEEDERS) continue
    const c = cleanItem(item, false)
    if (c) { out.seeders[key] = c; n++ }
  }
  out.folders = cleanFolders(k.folders)
  out.places = cleanPlaces(k.places)
  out.tags = cleanTags(k.tags)
  out.tagged = cleanTaggedAll(k.tagged)
  out.removedDevices = cleanRemovedDevices(k.removedDevices)
  out.devices = cleanDevices(k.devices, out.removedDevices)
  for (const [key, item] of Object.entries(k.admits && typeof k.admits === 'object' ? k.admits : {})) {
    if (!ADMIT_KEY.test(key)) continue
    const c = cleanAdmit(key, item)
    if (c) out.admits[key] = c
  }
  out.admits = capAdmits(out.admits)
  return out
}

// The later item; on a tie a removal wins, then the larger JSON, so every
// device picks the same one whatever order it merges in.
function later (x, y) {
  if (x.at !== y.at) return x.at > y.at
  if (!!x.removed !== !!y.removed) return !!x.removed
  return JSON.stringify(x) > JSON.stringify(y)
}

function mergeSection (a, b, now) {
  const out = {}
  for (const src of [a, b]) {
    for (const [id, item] of Object.entries(src)) {
      if (!out[id] || later(item, out[id])) out[id] = item
    }
  }
  for (const [id, item] of Object.entries(out)) {
    if (item.removed && item.at < now - TOMBSTONE_MS) delete out[id]
  }
  return out
}

// Both keyrings' items, the later of each; old removals dropped.
function merge (a, b, now = Date.now()) {
  a = clean(a)
  b = clean(b)
  const out = { v: 1, files: mergeSection(a.files, b.files, now), seeders: mergeSection(a.seeders, b.seeders, now) }
  out.folders = mergeRecords(a.folders, b.folders, now)
  out.places = mergeRecords(a.places, b.places, now)
  for (const id of Object.keys(out.places)) if (!out.files[id]) delete out.places[id]
  out.tags = mergeTags(a.tags, b.tags, now)
  out.tagged = mergeTagged(a.tagged, b.tagged, now)
  for (const key of Object.keys(out.tagged)) if (!out.files[key.split(':')[0]]) delete out.tagged[key]
  out.removedDevices = mergeRemovedDevices(a.removedDevices, b.removedDevices, now)
  out.devices = mergeDevices(a.devices, b.devices, out.removedDevices)
  out.admits = mergeSection(a.admits, b.admits, now)
  for (const [key, item] of Object.entries(out.admits)) {
    const file = out.files[key.split(':')[0]]
    if (!file || file.removed || (!item.removed && item.at < now - TOMBSTONE_MS)) delete out.admits[key]
  }
  out.admits = capAdmits(out.admits)
  return out
}

// The files in a keyring that are still there.
function files (k) {
  return Object.values(clean(k).files).filter((i) => !i.removed).map((i) => i.entry)
}

// Live requests to be let into a file: [{ sheetId, writerKey, proof }].
function admits (k) {
  return Object.entries(clean(k).admits).filter(([, i]) => !i.removed).map(([key, i]) => {
    const [sheetId, writerKey] = key.split(':')
    return { sheetId, writerKey, proof: i.proof }
  })
}

function seeders (k) {
  return Object.entries(clean(k).seeders).filter(([, i]) => !i.removed).map(([key]) => key)
}

function devices (k) {
  return Object.keys(clean(k).devices)
}

module.exports = { deriveKeys, topicOf, signClaim, empty, seal, checkSealed, open, clean, merge, files, seeders, devices, admits, cleanDevices, mergeDevices, MAX_BYTES, MAX_DEVICES, MAX_ADMITS, TOMBSTONE_MS }
