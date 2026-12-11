// Keeping this person's keyring on their seeders up to date
// (proposals/2026-10-07-phrase-recovers-files.md, step 3).
//
// On by default once the device has a seeder. When this device's files or
// seeders change, it fetches the keyring from each seeder, merges in what
// changed here, seals it with the next seq and puts it on every seeder. At
// most once a minute, and a check every minute catches changes nothing
// told it about.
//
// What changed here, against the last keyring this device wrote
// (`keyring:local` in localDb):
//   - a file here that is new, or whose entry differs: listed, now;
//   - a file the keyring lists that this device removed, saw deleted or
//     saw move away: marked removed, now. A file this device never had
//     (another device's) stays as it is;
//   - each paired seeder: listed;
//   - this device's folders and placements (folders.js), merged in. Ones
//     that came from elsewhere are taken in here after the merge.
//   - each file this device cannot edit yet although you are a member of it:
//     a request to be let in, under `admits`. A device that can edit the file
//     lets it in when it next reads the keyring, and whichever device sees it
//     let in marks the request done (proposals/2026-12-08-edit-access-via-seeder.md,
//     pearoffice #334).

const b4a = require('b4a')
const { deriveKeys, empty, seal, open, clean, merge, files: filesOf, admits: admitsOf, mergeDevices } = require('./keyring')
const { deviceProof } = require('./membership')
const { mergeRecords } = require('./folders')
const { mergeTags, mergeTagged } = require('./tags')
const { mergeRemovedDevices } = require('./devices')

const hex = (buf) => b4a.toString(buf, 'hex')

function createKeyringSync ({ engine, getSeeding, getOwnDevices, getFolders = () => null, getTags = () => null, getDevices = () => null, getJoin = () => null, emit = () => {}, log = () => {}, now = () => Date.now(), gapMs = 60 * 1000, checkMs = 60 * 1000, settleMs = 3000 }) {
  let keys = null
  let keysFor = null
  let timer = null
  let checker = null
  let running = null
  let lastRun = 0
  let closed = false

  function keysNow () {
    const seed = b4a.from(engine.identity.secretKey.subarray(0, 32))
    if (!keys || !b4a.equals(keysFor, seed)) { keys = deriveKeys(seed); keysFor = seed }
    return keys
  }

  async function local () {
    return (await engine.localDb.get('keyring:local'))?.value || { seq: 0, keyring: empty(), fingerprint: '', held: [] }
  }

  async function gone (sheetId) {
    for (const k of ['removed:', 'deleted:', 'moves:']) if (await engine.localDb.get(k + sheetId)) return true
    return false
  }

  const fingerprintOf = (files, seederKeys, folders, waits = []) => JSON.stringify([files.map((e) => JSON.stringify(e)).sort(), [...seederKeys].sort(), folders, waits.map((w) => w.sheetId + ':' + w.writerKey).sort()])

  const viewGet = async (base, key) => (await base.view.get(key))?.value

  // Files you are a member of that this device cannot edit yet: it has not
  // been let in (moves.followDevice asks on the join channel meanwhile).
  async function waiting () {
    const me = hex(engine.identity.publicKey)
    const out = []
    for (const [sheetId, base] of engine.bases) {
      if (closed) break
      try {
        if (!base.local || await gone(sheetId)) continue
        const writerKey = hex(base.local.key)
        if (!(await viewGet(base, 'member/' + me)) || await viewGet(base, 'device/' + writerKey)) continue
        out.push({ sheetId, writerKey, proof: deviceProof({ sheetId, identity: engine.identity, writerKey }) })
      } catch {}
    }
    return out
  }

  // Requests in the keyring: let in each device this one can (the same
  // checks as on the join channel), and mark done each one this device sees
  // let in. True when the keyring changed.
  async function handleAdmits (keyring) {
    const join = getJoin()
    let changed = false
    for (const { sheetId, writerKey, proof } of admitsOf(keyring)) {
      if (closed) break
      const base = engine.bases.get(sheetId)
      if (!base) continue
      try {
        if (await viewGet(base, 'device/' + writerKey)) {
          const key = sheetId + ':' + writerKey
          keyring.admits[key] = { at: Math.max(now(), keyring.admits[key].at + 1), removed: true }
          changed = true
          continue
        }
        if (join && base.writable && base.local && hex(base.local.key) !== writerKey) {
          log('keyring: letting in a device for ' + sheetId.slice(0, 8))
          await join.admitDevice(sheetId, proof)
        }
      } catch (e) { log('keyring: admit failed: ' + e.message) }
    }
    return changed
  }

  async function withLocalChanges (keyring, files, seederKeys, folders, waits = []) {
    const k = clean(keyring)
    const at = now()
    const here = new Set()
    // A change made here is always later than the version it replaces, even
    // within the same millisecond; otherwise the merge's tie-break could keep
    // the old one (as PearCal's keyringSync.js).
    const after = (item) => Math.max(at, item ? item.at + 1 : 0)
    for (const e of files) {
      here.add(e.sheetId)
      const item = k.files[e.sheetId]
      if (!item || item.removed || JSON.stringify(item.entry) !== JSON.stringify(e)) k.files[e.sheetId] = { at: after(item), entry: e }
    }
    for (const [id, item] of Object.entries(k.files)) {
      if (!item.removed && !here.has(id) && await gone(id)) k.files[id] = { at: after(item), removed: true }
    }
    for (const s of seederKeys) if (!k.seeders[s] || k.seeders[s].removed) k.seeders[s] = { at }
    k.folders = mergeRecords(k.folders, folders.folders, at)
    k.places = mergeRecords(k.places, folders.places, at)
    k.tags = mergeTags(k.tags, folders.tags, at)
    k.tagged = mergeTagged(k.tagged, folders.tagged, at)
    k.removedDevices = mergeRemovedDevices(k.removedDevices, folders.removedDevices, at)
    k.devices = mergeDevices(k.devices, folders.devices, k.removedDevices)
    for (const w of waits) {
      const key = w.sheetId + ':' + w.writerKey
      const item = k.admits[key]
      if (!item || item.removed) k.admits[key] = { at: after(item), proof: w.proof }
    }
    return k
  }

  // Files another of your devices made while this one was not online with it
  // (proposals/2026-12-04-new-files-via-seeder.md, peerloom-seeder #24). The
  // keyring lists them with their keys; open each one this device has never
  // had, the way a restore does. ownDevices.take skips anything removed,
  // deleted or moved here, or already joining. Pointed at the seeders that
  // hold the keyring first, so it can open while the device that made it is off.
  async function takeNew (keyring, seederKeys) {
    const own = getOwnDevices()
    const seeding = getSeeding()
    if (!own || !seeding || closed) return 0
    const fresh = []
    for (const e of filesOf(keyring)) {
      if (engine.bases.get(e.sheetId)) continue
      let skip = false
      for (const k of ['groups:joined:', 'removed:', 'deleted:', 'moves:', 'joins:pending:']) {
        if (await engine.localDb.get(k + e.sheetId)) { skip = true; break }
      }
      if (!skip) fresh.push(e)
    }
    if (!fresh.length || closed) return 0
    for (const e of fresh) seeding.hint(e.sheetId, seederKeys)
    log('keyring: opening ' + fresh.length + ' file(s) from another device')
    await own.take(fresh)
    return fresh.length
  }

  // Pull a newer keyring from seeders when nothing changed locally, so an idle
  // device still learns about removed devices, folders and tags.
  async function pull (seederKeys, last) {
    const seeding = getSeeding()
    if (!seeding || !seederKeys.length || closed) return { pulled: false }
    const ks = keysNow()
    const locator = hex(ks.locator)
    const got = await Promise.all(seederKeys.map((s) => seeding.keyringGet(s, locator).catch(() => null)))
    let seq = last.seq
    let keyring = clean(last.keyring)
    let newer = false
    for (const rec of got) {
      if (!rec || rec.seq <= last.seq) continue
      const theirs = open(rec, ks)
      if (!theirs) continue
      seq = Math.max(seq, rec.seq)
      keyring = merge(keyring, theirs, now())
      newer = true
    }
    if (!newer || closed) return { pulled: false }
    if (getFolders()) await getFolders().take({ folders: keyring.folders, places: keyring.places })
    if (getTags()) await getTags().take({ tags: keyring.tags, tagged: keyring.tagged })
    if (getDevices()) await getDevices().takeRemoved(keyring.removedDevices)
    await takeNew(keyring, seederKeys)
    const marked = await handleAdmits(keyring)
    if (closed) return { pulled: true }
    await engine.localDb.put('keyring:local', { ...last, seq, keyring, at: now() })
    // A request marked done here goes back to the seeders.
    if (marked) run({ force: true })
    return { pulled: true, seq }
  }

  async function write ({ force = false } = {}) {
    const seeding = getSeeding()
    const own = getOwnDevices()
    if (!seeding || !own || closed) return { written: false }
    const seederKeys = (await seeding.list()).map((s) => s.seederKey)
    if (!seederKeys.length) return { written: false }
    const files = await own.entries()
    // Folders, tags, active devices and removed devices go in together.
    const activeDevices = getDevices() ? await getDevices().allActive() : {}
    const folders = {
      ...(getFolders() ? await getFolders().all() : { folders: {}, places: {} }),
      ...(getTags() ? await getTags().all() : { tags: {}, tagged: {} }),
      removedDevices: getDevices() ? await getDevices().allRemoved() : {},
      devices: activeDevices
    }
    const fingerprintFolders = { ...folders, devices: Object.keys(activeDevices).sort() }
    const waits = await waiting()
    const last = await local()
    const fingerprint = fingerprintOf(files, seederKeys, fingerprintFolders, waits)
    if (!force && fingerprint === last.fingerprint && seederKeys.every((s) => last.held.includes(s))) {
      await pull(seederKeys, last)
      return { written: false }
    }

    const ks = keysNow()
    const locator = hex(ks.locator)
    let keyring = await withLocalChanges(last.keyring, files, seederKeys, folders, waits)
    let seq = last.seq
    const got = await Promise.all(seederKeys.map((s) => seeding.keyringGet(s, locator).catch(() => null)))
    for (const rec of got) {
      if (!rec) continue
      const theirs = open(rec, ks)
      if (!theirs) continue
      seq = Math.max(seq, rec.seq)
      keyring = merge(keyring, theirs, now())
    }
    keyring = merge(keyring, empty(), now()) // drops removals older than 30 days
    // Folders, tags and removed devices changed on a device this one has not met lately.
    if (getFolders()) await getFolders().take({ folders: keyring.folders, places: keyring.places })
    if (getTags()) await getTags().take({ tags: keyring.tags, tagged: keyring.tagged })
    if (getDevices()) await getDevices().takeRemoved(keyring.removedDevices)
    await takeNew(keyring, seederKeys)
    await handleAdmits(keyring)
    if (closed) return { written: false }
    seq = Math.max(seq + 1, 1)
    const rec = seal(keyring, ks, seq)
    const held = []
    let behind = false
    for (const s of seederKeys) {
      try {
        await seeding.keyringPut(s, rec)
        held.push(s)
      } catch (e) {
        if (/newer/.test(e.message)) behind = true
        log('keyring not backed up to ' + s.slice(0, 8) + ': ' + e.message)
      }
    }
    await engine.localDb.put('keyring:local', { seq, keyring, fingerprint, held, at: now() })
    emit('keyring:changed', { seeders: held.length })
    // Another device wrote in between: merge its version in and write again.
    if (behind) poke({ soon: true })
    return { written: true, seq, held }
  }

  // A run asked for during another one gets a run of its own after it: the
  // one under way may have read the file list before the change.
  let queued = null
  let queuedForce = false
  function run (opts = {}) {
    if (running) {
      queuedForce = queuedForce || opts.force === true
      if (!queued) {
        queued = running.then(() => {
          const force = queuedForce
          queued = null
          queuedForce = false
          return run({ force })
        })
      }
      return queued
    }
    lastRun = now()
    running = write(opts).catch((e) => { log('keyring: ' + e.message); return { written: false, error: e.message } }).finally(() => { running = null })
    return running
  }

  // Something changed: write within `settleMs`. Only the minute check waits out
  // `gapMs`; a change is written straight away so a file made just before the
  // app closes still reaches the seeder (proposals/2026-12-04-new-files-via-seeder.md).
  function poke ({ soon = true } = {}) {
    if (closed || timer) return
    const wait = soon ? settleMs : Math.max(settleMs, lastRun + gapMs - now())
    timer = setTimeout(() => { timer = null; run() }, wait)
    if (timer.unref) timer.unref()
  }

  function start () {
    if (closed) return
    poke({ soon: true })
    checker = setInterval(() => poke({ soon: false }), checkMs)
    if (checker.unref) checker.unref()
  }

  // For Settings: how many seeders hold the latest version, and when.
  async function status () {
    const last = await local()
    const seeding = getSeeding()
    const paired = seeding ? (await seeding.list()).map((s) => s.seederKey) : []
    return { seeders: last.held.filter((s) => paired.includes(s)).length, paired: paired.length, at: last.at || null }
  }

  function close () {
    closed = true
    clearTimeout(timer)
    clearInterval(checker)
  }

  return { start, poke, run, status, close }
}

module.exports = { createKeyringSync }
