/* global Bare */
// Builds the PearOffice engine on @peerloom/core. Split from bare.js so tests
// can build it in Node with an injected corestore and swarm.

const b4a = require('b4a')
const { createGroupEngine } = require('@peerloom/core/engine')
const { createSheets } = require('./sheets')
const { createApplyOps } = require('./sheetWire')
const { createSheetMethods } = require('../sheet/sheetMethods')
const { createFileMethods } = require('./fileMethods')
const { createDocMethods } = require('../doc/docMethods')
const { createMediaMethods } = require('../media/mediaMethods')
const { createSlidesMethods } = require('../slides/slidesMethods')
const { createHistoryMethods } = require('./historyMethods')
const { createFontMethods } = require('./fontMethods')
const { createJoinService } = require('./join')
const { createSeeding } = require('./seeding')
const { createMoves } = require('./moves')
const { createLinking } = require('./linking')
const { createDeleting } = require('./deleting')
const { createProfiles } = require('./profiles')
const { createDevices } = require('./devices')
const { createPresence } = require('./presence')
const { createRediscover } = require('./rediscover')
const { createWake } = require('./wake')
const { sleepWithApp } = require('./iosSleep')
const { createPictures } = require('./pictures')
const { createOwnDevices } = require('./ownDevices')
const { createKeyringSync } = require('./keyringSync')
const { createRestoring } = require('./restoring')
const { createFolders } = require('./folders')
const { createTags } = require('./tags')
const { deriveWriterKeyPair } = require('./membership')
const { createRelay } = require('./relay')
const { newRoot, identityFromRoot } = require('../shared/phrase')
const model = require('../sheet/sheetModel')

function createSheetEngine (opts = {}) {
  // platform: for tests; by default the host's (devices.js).
  const { createSwarm: makeSwarm, log = () => {}, platform, ...rest } = opts
  let engine = null
  let join = null
  let seeding = null
  let moves = null
  let linking = null
  let deleting = null
  let profiles = null
  let devices = null
  let presence = null
  let rediscover = null
  let pictures = null
  let ownDevices = null
  let keyring = null
  let restoring = null
  let folders = null
  let tags = null
  // The PeerLoom blind relay, direct first (proposals/2026-10-08-blind-relay.md).
  const relay = createRelay()
  // swarm.dht -> its direct-first wrapper. The wrapper maps to itself, so
  // once createSwarm has put it on the swarm, seeder code asking dhtOf for
  // swarm.dht gets the same wrapper back and is never wrapped twice.
  const relayingDhts = new WeakMap()
  const dhtOf = (dht) => {
    if (!relayingDhts.has(dht)) {
      const wrapped = relay.relayingDht(dht)
      relayingDhts.set(dht, wrapped)
      relayingDhts.set(wrapped, wrapped)
    }
    return relayingDhts.get(dht)
  }
  const emit = (event, data) => engine && engine.emit(event, data)

  // Set once close starts. Timers the engine sets for itself go through
  // `later`, so close stops them and none runs against closed stores.
  let stopped = false
  const timers = new Set()
  function later (fn, ms, { unref = false } = {}) {
    if (stopped) return
    const t = setTimeout(() => { timers.delete(t); if (!stopped) fn() }, ms)
    timers.add(t)
    if (unref && t.unref) t.unref()
  }

  const sheets = createSheets({
    emit,
    getBase: (sheetId) => engine && engine.bases.get(sheetId),
    getLocalDb: () => engine && engine.localDb,
    getStore: () => engine && engine.store,
    onSnapshot: (sheetId) => autoCompact(sheetId).catch((e) => log('tidy-up failed: ' + e.message)),
    onChange: (sheetId) => { if (pictures) pictures.changed(sheetId); sharedTagsChanged(sheetId) }
  })

  // A file's shared tags (proposals/2026-10-29-shared-tags.md): when they
  // change, put new ones on the file as this person's own tags (tags.js).
  const sharedSeen = new Map() // sheetId -> meta.tags as last seen, JSON
  function sharedTagsChanged (sheetId) {
    if (!tags) return
    const list = model.sharedTags(sheets.entryFor(sheetId).guarded.doc)
    const json = JSON.stringify(list)
    if (sharedSeen.get(sheetId) === json) return
    sharedSeen.set(sheetId, json)
    if (list.length) tags.applyShared(sheetId, list).catch((e) => log('shared tags not applied: ' + e.message))
  }

  // The owner's device tidies up a sheet by itself once its history passes
  // COMPACT_AT updates (proposals/2026-10-05-shared-compaction.md), unless an
  // invite link is out. Checked each time the sheet saves a local snapshot.
  const COMPACT_AT = Number(opts.compactAt) || 50000
  const compacting = new Set()
  async function autoCompact (sheetId) {
    const base = engine && engine.bases.get(sheetId)
    if (!moves || !base || compacting.has(sheetId) || base.view.core.length < COMPACT_AT) return
    const sheet = (await base.view.get('sheet'))?.value
    if (!sheet || sheet.owner !== b4a.toString(engine.identity.publicKey, 'hex')) return
    if ((await base.view.get('moved')) || (await base.view.get('deleted'))) return
    if (await moves.openInvites(sheetId)) return
    compacting.add(sheetId)
    try {
      const r = await moves.compact(sheetId)
      emit('sheet:tidied', { from: sheetId, to: r.sheetId, updates: base.view.core.length })
    } finally {
      compacting.delete(sheetId)
    }
  }

  const deps = { getJoin: () => join, getMoves: () => moves, getProfiles: () => profiles, getDevices: () => devices, getPictures: () => pictures, getRestoring: () => restoring, getTags: () => tags }
  const methods = {
    ...createFileMethods(sheets, deps),
    ...createSheetMethods(sheets, deps),
    ...createDocMethods(sheets, deps),
    ...createMediaMethods(sheets, deps),
    ...createSlidesMethods(sheets, deps),
    ...createFontMethods(sheets, deps),
    ...createHistoryMethods(sheets),
    // Who has a sheet open (proposals/2026-10-05-presence.md).
    'sheet:presence': async ({ sheetId, ...state }) => { if (presence) presence.set(sheetId, state); return {} },
    'sheet:present': async ({ sheetId }) => ({ people: presence ? presence.list(sheetId) : [] }),
    // A sheet came on screen or left it: look again for its other devices
    // while it is open and nobody is connected (src/worklet/rediscover.js).
    'sheet:visible': async ({ sheetId, visible }) => { if (rediscover) rediscover.visible(sheetId, !!visible); return {} },
    // Your linked devices and their names (proposals/2026-10-07-device-names.md).
    'app:devices': async () => (devices ? devices.list() : []),
    'app:restoreStatus': async () => (restoring ? restoring.status() : null),
    'file:recoverCopy': async ({ sheetId }) => moves.recoverCopy(sheetId),
    // "Connect anywhere" in Settings: this device only, never synced.
    'app:relay': async () => {
      const stats = engine.swarm ? dhtOf(engine.swarm.dht).relayStats : null
      return { useRelay: relay.useRelay, configured: relay.configured, stats, relayDials: stats ? stats.relayed : 0, lastDirectFailure: stats ? stats.lastDirectFailure : null }
    },
    'app:setRelay': async ({ on }) => ({ useRelay: await relay.save(engine.localDb, on !== false) }),
    'app:keyring': async () => (keyring ? keyring.status() : { seeders: 0, paired: 0, at: null }),
    'app:renameDevice': async ({ deviceKey, name }) => { await devices.rename(deviceKey, name); return { ok: true } },
    'app:removeDevice': async ({ deviceKey }) => devices.remove(deviceKey),
    // This person's folders (proposals/2026-10-10-folders.md).
    'file:folders': async () => (folders ? folders.list() : { folders: [], places: {} }),
    'file:newFolder': async ({ name }) => folders.create(name),
    'file:renameFolder': async ({ id, name }) => folders.rename(id, name),
    'file:deleteFolder': async ({ id }) => folders.remove(id),
    'file:place': async ({ sheetId, folder }) => folders.place(sheetId, folder === undefined ? null : folder),
    // This person's tags (proposals/2026-10-28-file-tags.md).
    'file:tags': async () => (tags ? tags.list() : { tags: [], files: {} }),
    'file:newTag': async ({ name }) => tags.create(name),
    'file:renameTag': async ({ id, name }) => tags.rename(id, name),
    'file:deleteTag': async ({ id }) => tags.remove(id),
    'file:tag': async ({ sheetId, id, on }) => tags.tag(sheetId, id, on !== false),
    'seeder:pair': async ({ link, name }) => seeding.pair(link, { name }),
    'seeder:list': async () => seeding.list(),
    'seeder:rename': async ({ seederKey, name }) => { await seeding.rename(seederKey, name); return { ok: true } },
    'seeder:sheet': async ({ sheetId }) => seeding.sheetSeeders(sheetId),
    'seeder:removeFromSheet': async ({ sheetId, seederKey }) => seeding.removeFromSheet(sheetId, seederKey),
    'seeder:addToSheet': async ({ sheetId, seederKey }) => seeding.addToSheet(sheetId, seederKey),
    'seeder:stopPreview': async ({ seederKey }) => seeding.stopPreview(seederKey),
    'seeder:stopUsing': async ({ seederKey }) => seeding.stopUsing(seederKey),
    'sheet:removeLocal': async ({ sheetId }) => deleting.removeLocal(sheetId),
    // Stop a join that is still waiting; if its keys had arrived, also
    // remove what was opened.
    'sheet:cancelJoin': async ({ sheetId }) => {
      await join.cancel(sheetId)
      if (engine.bases.get(sheetId)) return deleting.removeLocal(sheetId, { reason: 'join cancelled' })
      emit('sheet:gone', { sheetId, reason: 'join cancelled' })
      return { ok: true }
    },
    'sheet:deleteForEveryone': async ({ sheetId }) => deleting.deleteForEveryone(sheetId),
    'link:start': async () => linking.start(),
    'link:answer': async ({ id, yes }) => linking.decide(id, yes === true),
    'link:join': async ({ link, replace }) => linking.join(link, { replace: replace === true }),
    'link:status': async () => linking.status(),
    // What taking on another identity would remove from this device: every
    // file here, and which of them nobody else is in (those are gone for good).
    'link:filesHere': async (args, ctx) => {
      const files = (await methods['file:list']({}, ctx)).filter((f) => !f.joining && !f.removed)
      const only = files.filter((f) => (f.people || 0) <= 1).map((f) => f.title || 'Untitled')
      return { total: files.length, onlyHere: only }
    },
    // Who else has a file, asked before it is removed from this device: how
    // many other people, your other devices by name, and whether a seeder
    // has a copy (which nobody can open without the file's keys).
    'file:copies': async ({ sheetId }, ctx) => {
      const { members, myRole } = await methods['file:members']({ sheetId }, ctx)
      let seeder = false
      for await (const _ of engine.bases.get(sheetId).view.createReadStream({ gt: 'seeder/', lt: 'seeder/~', limit: 1 })) seeder = true
      return { people: members.filter((x) => !x.isMe).length, owner: myRole === 'owner', devices: await devices.othersIn(sheetId), seeder }
    },
    'link:cancel': async () => linking.cancel(),
    'link:phrase': async () => ({ phrase: await linking.phrase() }),
    'app:restorePhrase': async ({ phrase, replace }) => linking.restore(phrase, { replace: replace === true }),
    // Close stores cleanly, then exit. The desktop shell calls this on quit.
    'app:close': async () => {
      try { await engine.close() } catch {}
      if (typeof Bare !== 'undefined') setTimeout(() => Bare.exit(0), 0)
      return { ok: true }
    }
  }
  // The same methods under file: names, for any kind of file.
  for (const name of ['visible', 'removeLocal', 'cancelJoin', 'deleteForEveryone']) methods['file:' + name] = methods['sheet:' + name]

  // Run a handler that reads what this apply batch wrote. The view shows it
  // only once the batch is done, which can take seconds on a busy device, so
  // call again until the handler says it saw it (true), for about 30 s. An op
  // that never shows (a forged delete, say) just stops being checked. One
  // round per sheet and kind at a time: a later call while one is running
  // is covered by it.
  const pendingShown = new Set()
  function untilShown (key, handler, waits = [0, 200, 500, 1000, 2000, 4000, 8000, 15000]) {
    if (pendingShown.has(key)) return
    pendingShown.add(key)
    let i = 0
    const attempt = () => handler().then((seen) => {
      if (!seen && ++i < waits.length) later(attempt, waits[i])
      else pendingShown.delete(key)
    }, (e) => { pendingShown.delete(key); log(key + ' failed: ' + e.message) })
    later(attempt, waits[0])
  }

  engine = createGroupEngine({
    appId: 'pearoffice',
    applyOps: createApplyOps({
      onUpdate: sheets.onUpdate,
      onMembership: (sheetId, type) => {
        const tell = () => { if (!(moves && moves.leaving(sheetId))) emit('sheet:members', { sheetId }) }
        tell()
        // Again once this apply batch is in the view, so a reader sees it
        // (a rename showing on a person chip, for one).
        later(tell, 200)
        if (presence) later(() => presence.recheck(sheetId).catch(() => {}), 200)
        // The view shows the change only once this apply batch is done.
        if ((type === 'seeder' || type === 'seederOff') && seeding) later(() => seeding.sweep().catch(() => {}), 200)
        if (type === 'move' && moves) untilShown('move:' + sheetId, () => moves.onMoved(sheetId))
        if (type === 'delete' && deleting) untilShown('delete:' + sheetId, () => deleting.onDeleted(sheetId))
        // Bring this person's name and picture in step with the sheet.
        if (profiles) later(() => profiles.reconcile(sheetId).catch(() => {}), 200)
        if (devices) later(() => devices.reconcile(sheetId).catch(() => {}), 200)
        if (type === 'deviceName') later(() => emit('devices:changed', {}), 300)
      },
      log
    }),
    methods,
    // Writers are admitted only by PearOffice's own inviteUse and role ops,
    // never by core's pair channel: never mint core addWriter ops, and refuse
    // any that arrive.
    // A new device's identity comes from a fresh 12-word root (phrase.js).
    newIdentity: async (localDb) => {
      const root = newRoot()
      await localDb.put('phrase:root', { root: b4a.toString(root, 'hex') })
      return identityFromRoot(root)
    },
    writerKeyPair: ({ groupId, identity, deviceKey }) => deriveWriterKeyPair(identity.secretKey.subarray(0, 32), deviceKey, groupId),
    mintAddWriter: () => null,
    authorizeWriter: () => false,
    // Same swarm core would build, plus the join handshake on every
    // connection. Core calls this during init, after localDb is ready.
    createSwarm: (args) => {
      // Read the switch before any dial; until then nothing relays.
      relay.hydrate(engine.localDb).catch(() => {})
      const Hyperswarm = require('hyperswarm')
      // Hyperswarm can swap a working connection for a dead one; see hyperswarmDupPatch.js.
      require('./hyperswarmDupPatch').applyDupFix(Hyperswarm)
      const swarm = makeSwarm ? makeSwarm(args) : new Hyperswarm({ ...args, relayThrough: relay.swarmRelayThrough })
      // The swarm's own dials go through the direct-first wrapper too, so any
      // failed direct dial to a member switches it to the relay (relay.js).
      // The server the swarm already made is untouched: only outbound dials
      // pick a relay.
      swarm.dht = dhtOf(swarm.dht)
      // Sign this device out after another linked device removed it
      // (proposals/2026-12-03-remove-linked-device.md).
      async function signOutSelf () {
        log('this device was removed: signing out and rotating identity')
        if (ownDevices) ownDevices.close()
        if (keyring) keyring.close()
        if (seeding) await seeding.close().catch(() => {})
        if (restoring) restoring.close()
        if (presence) presence.close()
        if (rediscover) rediscover.close()
        const ids = []
        for await (const { value } of engine.localDb.createReadStream({ gt: 'groups:joined:', lt: 'groups:joined:~' })) if (value && value.groupId) ids.push(value.groupId)
        for (const id of ids) {
          await deleting.removeLocal(id, { reason: 'removed' })
          await engine.localDb.del('removed:' + id)
        }
        const prefixes = ['folder:', 'place:', 'tag:', 'tagged:', 'seeders:', 'devices:', 'deviceSeen:', 'deviceRemoved:', 'recovered:', 'removed:', 'deleted:', 'moves:', 'joins:pending:', 'sharedTags:', 'shareTags:', 'myfonts:']
        for (const prefix of prefixes) {
          const keys = []
          for await (const { key } of engine.localDb.createReadStream({ gt: prefix, lt: prefix + '~' })) keys.push(key)
          for (const key of keys) await engine.localDb.del(key)
        }
        for (const key of ['profile', 'keyring:local', 'restore:status', 'restore:pending', 'link:pending', 'phraseNudged', 'welcomeBack']) {
          await engine.localDb.del(key)
        }
        const root = newRoot()
        const id = identityFromRoot(root)
        const now = Date.now()
        await engine.localDb.put('phrase:root', { root: b4a.toString(root, 'hex') })
        await engine.localDb.put('identity', { publicKey: b4a.toString(id.publicKey, 'hex'), secretKey: b4a.toString(id.secretKey, 'hex'), createdAt: now })
        await engine.localDb.put('onboarded', { at: now })
        await engine.localDb.put('unlinkedNotice', { at: now })
        emit('app:unlinked', {})
      }

      profiles = createProfiles({ engine, getJoin: () => join, emit, log })
      devices = createDevices({ engine, getJoin: () => join, getPresence: () => presence, getOwnDevices: () => ownDevices, getKeyring: () => keyring, onSelfRemoved: signOutSelf, emit, log, platform })
      later(() => devices.pruneRemoved().catch(() => {}), 0)
      join = createJoinService({ engine, emit, onProfile: (sheetId, op) => (op && op.type === 'deviceName' ? devices.take(sheetId, op) : profiles.take(sheetId, op)), kindOf: async (sheetId) => model.kind((await sheets.load(sheetId)).guarded.doc), onAdded: (sheetId) => { if (ownDevices) ownDevices.notify(sheetId); if (keyring) keyring.poke() }, leaving: (sheetId) => !!moves && moves.leaving(sheetId), getDevices: () => devices, log })
      presence = createPresence({ engine, emit, onSeen: (identity, device) => devices.seen(identity, device), log })
      rediscover = createRediscover({ engine, log })
      // Let core attach replication first, then add our channels.
      swarm.on('connection', (conn) => { Promise.resolve().then(() => { join.onConnection(conn); presence.onConnection(conn); if (ownDevices) ownDevices.onConnection(conn); if (linking) linking.listen(conn) }) })
      later(() => join.resume().catch((e) => log('resume joins failed: ' + e.message)), 0)
      pictures = createPictures({ engine, sheets, getSeeding: () => seeding, log })
      seeding = createSeeding({ engine, dhtOf, getPictures: () => pictures, log })
      later(() => seeding.start(), 0)
      folders = createFolders({ engine, emit, getOwnDevices: () => ownDevices, getKeyring: () => keyring, log })
      later(() => folders.prune().catch(() => {}), 0)
      // While this device shares a file's tags, a change to them updates the
      // file (file:shareTags).
      const onFileTags = (sheetId) => {
        engine.localDb.get('shareTags:' + sheetId).then((r) => (r && r.value ? methods['file:shareTags']({ sheetId, on: true }, engine) : null)).catch((e) => log('shared tags not updated: ' + e.message))
      }
      tags = createTags({ engine, emit, getOwnDevices: () => ownDevices, getKeyring: () => keyring, onFileTags })
      later(() => tags.prune().catch(() => {}), 0)
      // A file that moves to fresh keys stays in its folder and keeps its tags.
      const movesEmit = (event, data) => {
        if (event === 'sheet:moved' && data && data.to) {
          folders.carry(data.from, data.to).catch((e) => log('folder not carried: ' + e.message))
          tags.carry(data.from, data.to).catch((e) => log('tags not carried: ' + e.message))
        }
        emit(event, data)
      }
      moves = createMoves({ engine, sheets, getJoin: () => join, getDeleting: () => deleting, getPictures: () => pictures, onFollow: () => { if (keyring) keyring.poke({ soon: true }) }, emit: movesEmit, log })
      linking = createLinking({
        engine,
        getDevices: () => devices,
        log,
        // Every file on this device, frozen copies included (deleting.js).
        removeFiles: async () => {
          const ids = []
          for await (const { value } of engine.localDb.createReadStream({ gt: 'groups:joined:', lt: 'groups:joined:~' })) if (value && value.groupId) ids.push(value.groupId)
          for (const id of ids) {
            await deleting.removeLocal(id, { reason: 'removed' })
            // Not a choice to drop this file: the identity's other devices
            // may bring it back (ownDevices.js skips files marked removed).
            await engine.localDb.del('removed:' + id)
          }
          log('removed ' + ids.length + ' files to take on another identity')
        }
      })
      deleting = createDeleting({ engine, sheets, getSeeding: () => seeding, getPictures: () => pictures, emit, log })
      // Your devices keep the same files (proposals/2026-10-07-own-devices-files.md).
      ownDevices = createOwnDevices({
        engine,
        getJoin: () => join,
        getMoves: () => moves,
        getFolders: () => folders,
        getTags: () => tags,
        getDevices: () => devices,
        describe: (sheetId) => {
          const e = sheets.peek(sheetId)
          return e ? { title: model.title(e.guarded.doc), kind: e.guarded.doc.getMap('meta').get('kind') } : null
        },
        emit,
        log
      })
      later(() => ownDevices.start(), 0)
      // The keyring on your seeders (proposals/2026-10-07-phrase-recovers-files.md).
      keyring = createKeyringSync({
        engine,
        getSeeding: () => seeding,
        getOwnDevices: () => ownDevices,
        getFolders: () => folders,
        getTags: () => tags,
        getDevices: () => devices,
        getJoin: () => join,
        emit,
        log,
        ...(opts.keyringGapMs ? { gapMs: opts.keyringGapMs, checkMs: opts.keyringGapMs, settleMs: Math.min(3000, opts.keyringGapMs) } : {}),
        ...(opts.keyringNow ? { now: opts.keyringNow } : {}) // tests: a frozen clock
      })
      later(() => keyring.start(), 5000, { unref: true })
      // After a restore from the phrase: bring the files back.
      restoring = createRestoring({
        engine,
        getSeeding: () => seeding,
        getOwnDevices: () => ownDevices,
        getFolders: () => folders,
        getTags: () => tags,
        getDevices: () => devices,
        emit,
        log,
        ...(opts.restoreLookMs ? { lookMs: opts.restoreLookMs, settleMs: Math.min(5000, opts.restoreLookMs) } : {})
      })
      later(() => restoring.start().catch(() => {}), 1000)
      // Core has no hook for "init finished", so catch up a little after
      // start, and once more later: open sheets that came with a device link,
      // follow sheets that moved, ask to be admitted where needed.
      for (const ms of [2000, 10000]) {
        later(async () => {
          try { await linking.resume() } catch (e) { log('link resume failed: ' + e.message) }
          try { await moves.resume() } catch {}
          try { await deleting.resume() } catch {}
          try { await profiles.reconcileAll() } catch {}
          try { await devices.reconcileAll() } catch {}
          try { await pictures.resume() } catch {}
        }, ms, { unref: true })
      }
      return swarm
    },
    ...rest
  })
  // Files still opening. Core's close closes only the bases that finished
  // opening; one still opening when the store closes fails inside Autobase
  // with an uncaught error that can stop the worklet. Close waits for them
  // and refuses new ones.
  const opening = new Set()
  const tracked = (fn) => async (...args) => {
    if (stopped) throw new Error('PearOffice is closing')
    const p = fn(...args)
    opening.add(p)
    try { return await p } finally { opening.delete(p) }
  }
  engine.joinGroup = tracked(engine.joinGroup)
  engine.createGroup = tracked(engine.createGroup)
  engine.linkedDevices = () => (devices ? devices.linkedKeys() : Promise.resolve([]))

  const coreClose = engine.close
  engine.close = async () => {
    stopped = true
    for (const t of timers) clearTimeout(t)
    timers.clear()
    if (opening.size) {
      // A file waiting on data from a peer can take a while: not forever.
      let timer = null
      const gaveUp = new Promise((resolve) => { timer = setTimeout(resolve, 15000) })
      await Promise.race([Promise.allSettled([...opening]), gaveUp])
      clearTimeout(timer)
    }
    try { await sheets.flushSnapshots() } catch {}
    if (join) join.close()
    if (seeding) { try { await seeding.close() } catch {} }
    if (moves) moves.close()
    if (deleting) deleting.close()
    if (linking) linking.close()
    if (ownDevices) ownDevices.close()
    if (keyring) keyring.close()
    if (restoring) restoring.close()
    if (profiles) profiles.close()
    if (devices) devices.close()
    if (presence) presence.close()
    if (rediscover) rediscover.close()
    if (pictures) { try { await pictures.close() } catch {} }
    return coreClose()
  }
  // Phones: rebuild the swarm when the worklet resumes after a pause.
  const wake = createWake({ getSwarm: () => engine.swarm, log })
  if (typeof Bare !== 'undefined' && Bare.on) {
    Bare.on('suspend', () => wake.suspended())
    const resumed = () => { wake.resumed().catch(() => {}) }
    // An iPhone closes them itself while away (iosSleep.js), so only a short
    // trip leaves something to rebuild.
    if (Bare.platform === 'ios') sleepWithApp(Bare, () => engine.swarm, { onShortTrip: resumed, log })
    else Bare.on('resume', resumed)
  }
  engine.wake = wake
  engine.sheets = sheets
  engine.autoCompact = autoCompact // for tests
  engine.checkTidied = (sheetId) => deleting.checkTidied(sheetId) // for tests
  engine.methods = methods
  Object.defineProperty(engine, 'join', { get: () => join })
  Object.defineProperty(engine, 'seeding', { get: () => seeding })
  Object.defineProperty(engine, 'deleting', { get: () => deleting })
  Object.defineProperty(engine, 'profiles', { get: () => profiles })
  Object.defineProperty(engine, 'devices', { get: () => devices })
  Object.defineProperty(engine, 'presence', { get: () => presence })
  Object.defineProperty(engine, 'rediscover', { get: () => rediscover })
  Object.defineProperty(engine, 'pictures', { get: () => pictures })
  Object.defineProperty(engine, 'ownDevices', { get: () => ownDevices })
  Object.defineProperty(engine, 'keyring', { get: () => keyring })
  Object.defineProperty(engine, 'folders', { get: () => folders })
  Object.defineProperty(engine, 'tags', { get: () => tags })
  engine.relay = relay // for tests
  Object.defineProperty(engine, 'restoring', { get: () => restoring })
  return engine
}

module.exports = { createSheetEngine }
