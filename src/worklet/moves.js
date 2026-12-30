// Removing someone by moving the sheet to a fresh key (wire protocol proposal,
// section 7, with a new sheet id; see the proposal's changes after approval).
//
// Owner:   build a new sheet with new keys, carry the remaining members and the
//          current content into it, then append `move` to the old sheet with
//          the new keys sealed to each remaining person. The old sheet freezes.
// Others:  on seeing `move`, open their sealed entry, join the new sheet and
//          get their device admitted. No entry means they were removed.
//
// Compacting (proposals/2026-10-05-shared-compaction.md) is the same move
// with nobody removed: the new sheet's history is one update.
// Followers: once admitted to the new sheet, a writer device sends it what
// only its copy of the old sheet holds (edits made offline or during the
// move), so nothing typed in the old sheet is lost.
//
// Pictures (proposals/2026-10-06-document-images.md): the owner copies every
// picture still in the document into its picture core for the new file
// (under the new key) and points the references there. A tidy-up waits until
// the owner's device has them all; a removal goes ahead and leaves out what
// does not arrive in time (pictures.js). A follower does the same for
// pictures it added offline and for its own that were left out, from its old
// core.
//
// Local records:
//   moves:<oldSheetId>  { to: newSheetId | null, removed: bool, reason, carried, at }

const b4a = require('b4a')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const model = require('../sheet/sheetModel')
const m = require('./membership')
const { fileOps } = require('./yOps')
const { parseRef, hasPictures, missingLabel, REMOVAL_WAIT_MS } = require('./pictures')

const hex = (buf) => b4a.toString(buf, 'hex')
const DEVICE_RESEND_MS = 3000

function createMoves ({ engine, sheets, getJoin, getDeleting = () => null, getPictures = () => null, onFollow = () => {}, emit, log = () => {} }) {
  const following = new Map() // newSheetId -> { timer, device }
  let closed = false

  async function viewGet (sheetId, key) {
    const base = engine.bases.get(sheetId)
    if (!base) return null
    await base.ready()
    const node = await base.view.get(key)
    return node ? node.value : null
  }

  async function membersOf (sheetId) {
    const base = engine.bases.get(sheetId)
    const out = []
    for await (const { value } of base.view.createReadStream({ gt: 'member/', lt: 'member/~' })) out.push(value)
    return out
  }

  async function seedersOf (sheetId) {
    const base = engine.bases.get(sheetId)
    const out = []
    for await (const { value } of base.view.createReadStream({ gt: 'seeder/', lt: 'seeder/~' })) out.push(value.seederKey)
    return out
  }

  // --- owner side --------------------------------------------------------------

  async function removeMember (oldId, identity) {
    const me = hex(engine.identity.publicKey)
    if (identity === me) throw new Error('The owner cannot remove themselves')
    const members = await ownerCheck(oldId, 'Only the owner can remove people')
    if (!members.some((x) => x.identity === identity)) throw new Error('Not a member of this file')
    return moveSheet(oldId, members.filter((x) => x.identity !== identity), 'remove')
  }

  // A tidy-up: the same move, keeping everyone. Refused while an invite link
  // is out, since a move does not carry invites and the link would stop
  // working.
  async function compact (oldId) {
    const members = await ownerCheck(oldId, 'Only the owner can tidy up a file')
    if (await openInvites(oldId)) throw new Error('An invite link for this file has not been used yet')
    return moveSheet(oldId, members, 'compact')
  }

  async function ownerCheck (oldId, message) {
    const sheet = await viewGet(oldId, 'sheet')
    if (!sheet || sheet.owner !== hex(engine.identity.publicKey)) throw new Error(message)
    if (await viewGet(oldId, 'moved')) throw new Error('This file has already moved')
    return membersOf(oldId)
  }

  // Unused, unexpired invite links.
  async function openInvites (sheetId, now = Date.now()) {
    const base = engine.bases.get(sheetId)
    let n = 0
    for await (const { value } of base.view.createReadStream({ gt: 'invite/', lt: 'invite/~' })) {
      if (m.inviteEnds(value) <= now) continue
      if (await viewGet(sheetId, 'invite-used/' + value.inviteId)) continue
      n++
    }
    return n
  }

  // While a new copy is being written, the file list does not load files it
  // finds: that would put the half-written copy in memory beside the old one.
  let writing = 0
  const busy = () => writing > 0
  // Files this device is moving or has moved: an open editor is not told to
  // read one again (engine.js), since sheet:moved takes it to the new copy.
  const leaving = new Set()

  async function moveSheet (oldId, remaining, reason) {
    let newId
    let leftOut
    writing++
    leaving.add(oldId)
    try { ({ newId, leftOut } = await move(oldId, remaining, reason)) } catch (err) { leaving.delete(oldId); throw err } finally { writing-- }
    emit('sheet:moved', { from: oldId, to: newId, reason })
    log((reason === 'compact' ? 'tidied up ' : 'moved ') + oldId.slice(0, 8) + ' to ' + newId.slice(0, 8))
    if (getDeleting()) getDeleting().afterMove(oldId).catch(() => {})
    return { sheetId: newId, leftOut }
  }

  async function move (oldId, remaining, reason) {
    const old = await sheets.load(oldId)
    const title = model.title(old.guarded.doc)
    const { newId, created, leftOut } = await foundCopy(oldId, old, remaining, reason)

    // 4. Freeze the old sheet and hand each remaining person the new keys.
    const target = { sheetId: newId, groupKey: created.groupKey, encryptionKey: created.encryptionKey, bootstrap: created.bootstrap, name: title }
    await engine.append(oldId, m.moveOp({ sheetId: oldId, owner: engine.identity, target, recipients: remaining.map((x) => x.identity), reason }))
    // Everything this device had is in the new sheet already.
    await engine.localDb.put('moves:' + oldId, { to: newId, removed: false, reason, carried: true, at: Date.now() })
    // Frozen now, and everything in it is in the new one.
    sheets.forget(oldId)
    return { newId, leftOut }
  }

  // Steps 1 to 3 of a move: a new file founded by this device with the old
  // one's content, pictures and seeders, and `remaining` as its members.
  async function foundCopy (oldId, old, remaining, reason) {
    const me = hex(engine.identity.publicKey)
    const title = model.title(old.guarded.doc)
    const pictures = hasPictures(old.guarded.doc) ? getPictures() : null
    let missing = []
    if (pictures) {
      missing = await pictures.ensureAll(oldId, old.guarded.doc, reason === 'remove' ? { within: REMOVAL_WAIT_MS } : {})
      if (missing.length && reason !== 'remove') {
        const n = missing.length
        const alts = missing.map((x) => x.alt).filter(Boolean).join(', ')
        throw new Error(missingLabel(missing, 'file') + ' not on this device yet' + (alts ? ' (' + alts + ')' : '') + '. Try again once ' + (n === 1 ? 'it has' : 'they have') + ' arrived.')
      }
    }
    // The new file starts without what was deleted, also what undo still holds.
    if (old.undo) old.undo.clear()
    model.dropDeleted(old.guarded.doc)
    let state = model.encodeState(old.guarded.doc)

    // A phone may not have the memory for two copies of a big file: the old
    // one's worked-out values go (they are worked out again if asked for),
    // and the new one is only written here, and loaded when next used.
    old.values = null

    // 1. The new sheet, founded by this device.
    const created = await engine.createGroup({ name: title, derivedWriter: true })
    const newId = created.groupId
    const base = engine.bases.get(newId)
    // The pictures, copied under the new file's key.
    if (pictures) {
      const scratch = model.createDoc()
      try {
        model.applyUpdate(scratch, state)
        if (missing.length) pictures.leaveOut(scratch, missing.map((x) => x.ref))
        if (await pictures.rehome(oldId, newId, scratch) || missing.length) state = model.encodeState(scratch)
      } finally { scratch.destroy() }
    }
    const ownerRec = remaining.find((x) => x.identity === me)
    for (const op of m.foundingOps({ sheetId: newId, identity: engine.identity, writerKey: hex(base.local.key), name: ownerRec ? ownerRec.name : '', linkedDevices: await engine.linkedDevices(), manifestVersion: engine.store.manifestVersion })) {
      await engine.append(newId, op)
    }
    // 2. Everyone else who stays, with their role and name.
    for (const x of remaining) {
      if (x.identity === me) continue
      await engine.append(newId, m.memberOp({ sheetId: newId, owner: engine.identity, identity: x.identity, role: x.role, name: x.name }))
    }
    // 3. The current content, then the seeders, re-signed by the owner.
    // `start` marks where version history begins, and why
    // (proposals/2026-10-26-version-history.md).
    for (const op of fileOps(state)) await engine.append(newId, { ...op, start: reason || 'remove' })
    for (const seederKey of await seedersOf(oldId)) {
      await engine.append(newId, m.seederOp({ sheetId: newId, identity: engine.identity, seederKey }))
    }
    if (getJoin()) getJoin().addSheet(newId)
    return { newId, created, leftOut: missing.map(({ alt, font }) => ({ alt, font })) }
  }

  // After a restore from the phrase (restoring.js): a file nobody else can
  // let this device into comes back as a copy this person owns, with the
  // same title. The old one cannot be written to, so it is not told; this
  // device just treats it as moved. Others in it are invited again by hand.
  async function recoverCopy (oldId) {
    const me = hex(engine.identity.publicKey)
    if (!(await engine.localDb.get('recovered:' + oldId))) throw new Error('Only a file brought back by your recovery phrase can be copied this way')
    if ((await engine.localDb.get('moves:' + oldId))?.value) throw new Error('This file has already moved')
    const base = engine.bases.get(oldId)
    if (!base) throw new Error('This file has not arrived yet')
    await base.update()
    const members = await membersOf(oldId)
    const mine = members.find((x) => x.identity === me)
    if (!mine) throw new Error('This file has not fully arrived yet. Try again in a moment.')
    if (members.some((x) => x.identity !== me && (x.role === 'owner' || x.role === 'editor'))) throw new Error('Someone else in this file can let this device in')
    const old = await sheets.load(oldId)
    const { newId } = await foundCopy(oldId, old, [{ ...mine, role: 'owner' }], 'recovered')
    await engine.localDb.put('moves:' + oldId, { to: newId, removed: false, reason: 'recovered', carried: true, at: Date.now() })
    await engine.localDb.del('recovered:' + oldId)
    emit('sheet:moved', { from: oldId, to: newId, reason: 'recovered' })
    log('copied ' + oldId.slice(0, 8) + ' to ' + newId.slice(0, 8) + ' after a restore')
    if (getDeleting()) getDeleting().afterMove(oldId).catch(() => {})
    return { sheetId: newId }
  }

  // --- everyone else -------------------------------------------------------------

  // Called after apply records `moved` in a sheet, and on start for sheets
  // that moved while this device was off.
  // False while the view does not show the move yet: the engine calls again
  // until it does.
  async function onMoved (oldId) {
    const done = await engine.localDb.get('moves:' + oldId)
    if (done && (done.value.removed || engine.bases.get(done.value.to))) {
      if (done.value.to) followDevice(done.value.to, oldId)
      return true
    }
    const moved = await viewGet(oldId, 'moved')
    if (!moved) return false
    const me = hex(engine.identity.publicKey)
    const sealed = moved.sealed && moved.sealed[me]
    const target = sealed ? m.unseal(sealed, engine.identity) : null
    if (!target) {
      await engine.localDb.put('moves:' + oldId, { to: null, removed: true, at: Date.now() })
      emit('sheet:removed', { sheetId: oldId })
      log('removed from ' + oldId.slice(0, 8))
      return true
    }
    if (!engine.bases.get(target.sheetId)) {
      await engine.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: target.sheetId, groupKey: target.groupKey, encryptionKey: target.encryptionKey, bootstrap: target.bootstrap, name: target.name }), derivedWriter: true })
    }
    const reason = moved.reason === 'compact' ? 'compact' : 'remove'
    await engine.localDb.put('moves:' + oldId, { to: target.sheetId, removed: false, reason, carried: false, at: Date.now() })
    if (getJoin()) getJoin().addSheet(target.sheetId)
    emit('sheet:moved', { from: oldId, to: target.sheetId, reason })
    followDevice(target.sheetId, oldId)
    if (getDeleting()) getDeleting().afterMove(oldId).catch(() => {})
    return true
  }

  // Get this device admitted in the new sheet: send its proof on the join
  // channel until a writer has appended `admit` for it. Then, if it came
  // from a move (`fromId`), carry what only this device's old copy holds.
  function followDevice (sheetId, fromId = null) {
    if (closed || following.has(sheetId)) return
    const base = engine.bases.get(sheetId)
    if (!base) return
    const proof = m.deviceProof({ sheetId, identity: engine.identity, writerKey: hex(base.local.key) })
    const f = { timer: null }
    following.set(sheetId, f)
    const tick = async () => {
      try {
        await base.update()
        const dev = (await base.view.get('device/' + hex(base.local.key)))?.value
        if (dev) {
          if (fromId && !(await carry(fromId, sheetId).catch((e) => { log('carry failed: ' + e.message); return false }))) return
          clearInterval(f.timer)
          return
        }
        if (getJoin()) getJoin().sendDevice(sheetId, proof)
      } catch {}
    }
    f.timer = setInterval(tick, DEVICE_RESEND_MS)
    if (f.timer.unref) f.timer.unref()
    tick()
    // Also leave the request on your seeders, for when no device that can let
    // this one in is online now (keyringSync.js, pearoffice #334).
    try { onFollow(sheetId) } catch {}
  }

  // Send the new sheet what this device's copy of the old one has that the
  // new one lacks. Once per move; a viewer has nothing of its own to send.
  // False when it should be tried again: the device is admitted but the new
  // sheet does not take its writes yet.
  async function carry (oldId, newId) {
    const rec = (await engine.localDb.get('moves:' + oldId))?.value
    if (!rec || rec.carried || rec.to !== newId) return true
    const base = engine.bases.get(newId)
    if (!base || !engine.bases.get(oldId)) return true
    const member = await viewGet(newId, 'member/' + hex(engine.identity.publicKey))
    const writer = member && (member.role === 'owner' || member.role === 'editor')
    if (writer && !base.writable) return false
    if (writer) {
      const from = await sheets.load(oldId)
      const into = await sheets.load(newId)
      // The old sheet as loaded, plus its last saved copy: an edit made
      // offline can be missing from the first if the move rewound the view.
      const source = model.createDoc()
      model.applyUpdate(source, model.encodeState(from.guarded.doc))
      const saved = await sheets.savedState(oldId)
      if (saved) { try { model.applyUpdate(source, saved) } catch {} }
      const missing = model.missingFrom(source, into.guarded.doc)
      source.destroy()
      // The offline edits and, in the same update, pictures this device
      // added that are still in its old picture core moved to its new one:
      // the others never see a reference this file cannot read.
      const pictures = getPictures()
      const scratch = model.createDoc()
      model.applyUpdate(scratch, model.encodeState(into.guarded.doc))
      if (missing) model.applyUpdate(scratch, missing)
      if (pictures && hasPictures(scratch)) {
        const mine = await pictures.ownKey(oldId)
        await pictures.rehome(oldId, newId, scratch, (ref) => parseRef(ref).key === mine)
        await pictures.rehome(oldId, newId, scratch, (ref) => parseRef(ref).key === mine, { gone: true })
      }
      const update = model.missingFrom(scratch, into.guarded.doc)
      scratch.destroy()
      if (update) {
        model.applyUpdate(into.guarded.doc, update)
        sheets.noteLocal(newId, update)
        for (const op of fileOps(update)) await engine.append(newId, op)
        log('carried ' + update.byteLength + ' bytes from ' + oldId.slice(0, 8) + ' to ' + newId.slice(0, 8))
      }
    }
    await engine.localDb.put('moves:' + oldId, { ...rec, carried: true })
    return true
  }

  // On start: follow sheets that moved while this device was off, and ask to
  // be admitted wherever this identity is a member but this device is not yet
  // known (after a key move, or on a newly linked device).
  async function resume () {
    const me = hex(engine.identity.publicKey)
    for (const [sheetId, base] of engine.bases) {
      try {
        if (await viewGet(sheetId, 'moved')) { await onMoved(sheetId); continue }
        await base.update()
        const member = await viewGet(sheetId, 'member/' + me)
        const known = await viewGet(sheetId, 'device/' + hex(base.local.key))
        if (member && !known) followDevice(sheetId)
      } catch (e) { log('resume failed for ' + sheetId.slice(0, 8) + ': ' + e.message) }
    }
  }

  async function status (sheetId) {
    const rec = await engine.localDb.get('moves:' + sheetId)
    return rec ? rec.value : null
  }

  function close () {
    closed = true
    for (const f of following.values()) clearInterval(f.timer)
  }

  return { removeMember, compact, recoverCopy, membersOf, openInvites, onMoved, resume, followDevice, status, busy, leaving: (sheetId) => leaving.has(sheetId), close }
}

module.exports = { createMoves }
