// The join handshake, Protomux channel `pearoffice/join/1` (wire protocol
// proposal, section 5, as amended 2026-12-30). The invite link never contains
// the encryption key. A device of the owner first puts the person in the list
// of members, and hands over the key once its own copy of the file shows them.
//
//   joiner -> member   request  { inviteId, identity, name, proof, claim, device, here }
//   owner's device     appends  member, admit and inviteCancel
//   it -> joiner       welcome  { groupKey, bootstrap, encryptionKey, name, role }
//                      or reject { reason }
//   joiner opens the base and is done when it shows them as a member
//
// PearOffice 1.1.19 and older hand over the key first, and wait for
//   joiner -> members  claim    { claim, device }      repeated until applied
// which any writer appends as inviteUse. They ask with { inviteId, identity,
// name, proof } only.
//
// Members also use the channel to hand a writer something to append for
// them: `device` (a new device after a move) and `profile` (a viewer's signed
// name or picture change, proposals/2026-10-04-profiles-with-avatars.md).
// Older builds ignore message types they do not know.
//
// One channel type carries both roles: a device answers requests for sheets
// it holds and runs its own joins on the same channels.

const Protomux = require('protomux')
const c = require('compact-encoding')
const b4a = require('b4a')
const { verifyValueWithSigner } = require('@peerloom/core/records')
const { topicForKey } = require('@peerloom/core/swarm')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const m = require('./membership')

const PROTOCOL = 'pearoffice/join/1'
const CLAIM_RESEND_MS = 3000
// Hyperswarm looks a topic up once and then waits minutes before looking
// again. A joiner that looked before any member had announced would sit idle,
// so look again on a short timer while the join is pending.
const LOOKUP_EVERY_MS = [3000, 5000, 10000, 15000]
// A join that has found nobody to let it in for this long stops by itself:
// invites last at most 7 days (fileMethods.js).
const GIVE_UP_MS = 7 * 24 * 3600 * 1000
const hex = (buf) => b4a.toString(buf, 'hex')

const ENDED = 'This link does not work any more. Ask for a new one'
const BAD = 'This invite does not check out'
const USED = 'This invite has already been used or was cancelled'
const EXPIRED = 'This link has expired. Ask for a new one'
const OWNER_NEEDED = 'The person who shared this file needs PearOffice open to let you in'
const UPDATE = 'This link needs a newer PearOffice. Update the app, then open the link again'
// What 1.1.19 and older answer to every link the owner's device has to answer
// (membership.js, inviteOp).
const EXPIRED_OLD = 'This invite has expired'

// leaving(sheetId): this device is moving the file to new keys (moves.js).
// onAdded(sheetId): this device created, joined or followed a file (for
// ownDevices.js, which tells the person's other devices).
function createJoinService ({ engine, emit, onProfile = async () => {}, kindOf = async () => 'sheet', onAdded = () => {}, leaving = () => false, getDevices = () => null, log = () => {}, now = () => Date.now() }) {
  const muxes = new Set()
  const joins = new Map() // sheetId -> { link, welcome, channels:Set, timer, done }
  const recentlyAppended = new Map() // inviteId -> time
  const answering = new Map() // sheetId/inviteId -> the answer being worked on

  async function view (sheetId) {
    const base = engine.bases.get(sheetId)
    if (!base) return null
    await base.ready()
    return base.view
  }

  async function get (sheetId, key) {
    const v = await view(sheetId)
    if (!v) return null
    const node = await v.get(key)
    return node ? node.value : null
  }

  // --- connections -----------------------------------------------------------

  function onConnection (conn) {
    const mux = Protomux.from(conn)
    muxes.add(mux)
    conn.on('close', () => muxes.delete(mux))
    // Answer channels a peer opens for a sheet this device holds, also one that
    // was not open here yet when the connection came up.
    mux.pair({ protocol: PROTOCOL }, (id) => {
      const sheetId = id ? b4a.toString(id) : ''
      if (engine.bases.has(sheetId)) openChannel(mux, sheetId)
    })
    for (const [sheetId, j] of joins) if (!j.done) openChannel(mux, sheetId)
  }

  function addSheet (sheetId) {
    onAdded(sheetId)
  }

  function openChannel (mux, sheetId) {
    const id = b4a.from(sheetId)
    if (mux.opened({ protocol: PROTOCOL, id })) return null
    const ch = mux.createChannel({
      protocol: PROTOCOL,
      id,
      onopen: () => {
        const j = joins.get(sheetId)
        log('join channel open ' + sheetId.slice(0, 6) + (j ? ' (joining)' : ''))
        if (!j || j.done) return
        j.channels.add(ch)
        if (j.claimMsg) ch.msg.send(j.claimMsg)
        else if (!j.welcome) ch.msg.send(requestFor(sheetId, j))
      },
      onclose: () => {
        const j = joins.get(sheetId)
        log('join channel closed ' + sheetId.slice(0, 6))
        if (j) j.channels.delete(ch)
      }
    })
    if (!ch) return null
    ch.msg = ch.addMessage({ encoding: c.json, onmessage: (msg) => onMessage(ch, mux, sheetId, msg).catch((e) => log('join message failed: ' + e.message)) })
    ch.open()
    return ch
  }

  async function onMessage (ch, mux, sheetId, msg) {
    if (!msg || typeof msg.t !== 'string') return
    if (msg.t === 'request') return answerRequest(ch, mux, sheetId, msg)
    if (msg.t === 'claim') return takeClaim(sheetId, msg, hex(mux.stream.remotePublicKey))
    if (msg.t === 'device') return takeDevice(sheetId, msg, hex(mux.stream.remotePublicKey))
    if (msg.t === 'profile') return onProfile(sheetId, msg.op)
    const j = joins.get(sheetId)
    if (!j || j.done) return
    log('join got ' + msg.t + (msg.reason ? ': ' + msg.reason : ''))
    if (msg.t === 'welcome' && !j.welcome) {
      j.welcome = msg
      await persist(sheetId, j)
      emit('join:progress', { sheetId, stage: 'welcomed' })
      await openBase(sheetId, j)
    } else if (msg.t === 'reject' && !j.welcome && msg.reason !== EXPIRED_OLD) {
      j.reason = String(msg.reason || '').slice(0, 200)
      emit('join:progress', { sheetId, stage: 'waiting', reason: j.reason })
    }
  }

  // --- member side ---------------------------------------------------------

  // One at a time per invite, so it lets in one person.
  async function answerRequest (ch, mux, sheetId, msg) {
    if (typeof msg.inviteId !== 'string') return
    const key = sheetId + '/' + msg.inviteId
    const turn = (answering.get(key) || Promise.resolve()).then(() => answer(sheetId, msg, hex(mux.stream.remotePublicKey)))
    const settled = turn.catch(() => {}).then(() => { if (answering.get(key) === settled) answering.delete(key) })
    answering.set(key, settled)
    const reply = await turn
    log('answer request ' + msg.inviteId.slice(0, 6) + ': ' + (reply ? reply.reason || reply.t : 'left to the owner'))
    if (reply && !ch.closed) ch.msg.send(reply)
  }

  // The reply, or null when this device is not the one to answer.
  async function answer (sheetId, msg, node) {
    const reject = (reason) => ({ t: 'reject', reason })
    if (leaving(sheetId) || await get(sheetId, 'moved') || await get(sheetId, 'deleted')) return reject(ENDED)
    // Only the owner's devices let people in. A newcomer's screen says so by
    // itself, up to 1.1.19 it did not.
    const me = await get(sheetId, 'member/' + hex(engine.identity.publicKey))
    const owner = !!me && me.role === 'owner' && engine.bases.get(sheetId).writable
    if (!owner && msg.claim) return null
    const invite = await get(sheetId, 'invite/' + msg.inviteId)
    if (!invite) return reject('This device has not seen that invite yet')
    const p = msg.proof
    if (!p || p.purpose !== m.P.request || p.sheetId !== sheetId || p.inviteId !== msg.inviteId || p.invitePub !== invite.invitePub || !verifyValueWithSigner(p, 'invitePub')) return reject(BAD)
    if (!owner) return reject(OWNER_NEEDED)
    const mine = (await engine.localDb.get('groups:joined:' + sheetId))?.value
    if (!mine || !mine.encryptionKey) return reject('This device cannot share that file')
    const refused = msg.claim ? await letIn(sheetId, invite, msg, node) : await letInOld(sheetId, invite, p, msg.name, node)
    if (refused) return reject(refused)
    const kind = await kindOf(sheetId).catch(() => 'sheet')
    return { t: 'welcome', groupKey: mine.groupKey, bootstrap: mine.bootstrap, encryptionKey: mine.encryptionKey, name: mine.name || '', role: invite.role, kind }
  }

  const listed = async (sheetId, who) => !!(await get(sheetId, 'member/' + who))

  // True when a request for our own identity comes from a device marked removed.
  // Scoped to our identity because signing out keeps swarmIdentity (deviceKey).
  async function isRemovedDevice (sheetId, { identity, writerKey, node }) {
    const devices = getDevices()
    if (!devices || identity !== hex(engine.identity.publicKey)) return false
    if (node && await devices.isRemoved(node)) return true
    if (!writerKey) return false
    const removed = await devices.allRemoved()
    const seed = engine.identity.secretKey.subarray(0, 32)
    const mv = engine.store.manifestVersion
    for (const [dk, rec] of Object.entries(removed)) {
      if (rec && rec.removed && m.derivedWriterKey(seed, dk, sheetId, mv) === writerKey) return true
    }
    return false
  }

  // Put the person who asks in the list. Returns why they do not get the key,
  // or null once this device's own copy of the file lists them. Someone listed
  // already may ask again.
  async function letIn (sheetId, invite, { claim, device, here }, node) {
    if (!m.validAsk({ claim, device, here }, { sheetId, invite, node })) return BAD
    if (await isRemovedDevice(sheetId, { identity: claim.identity, writerKey: claim.writerKey, node })) return ENDED
    if (!(await listed(sheetId, claim.identity))) return await over(sheetId, invite) || list(sheetId, invite, claim.identity, claim.name, device)
    await takeDevice(sheetId, { device }, node)
    return null
  }

  // For people with PearOffice 1.1.19 or older, whose request has no claim:
  // their device is added when they send it (takeClaim). Goes in the release
  // after the first one with letIn (TODO.md); such a request is then answered
  // with UPDATE.
  async function letInOld (sheetId, invite, { identity: who }, name, node) {
    if (await isRemovedDevice(sheetId, { identity: who, node })) return ENDED
    const key = 'let-in-old:' + sheetId + ':' + invite.inviteId
    const had = (await engine.localDb.get(key))?.value
    if (await listed(sheetId, who)) return had && had.identity === who && had.node === node ? null : UPDATE
    if (!m.canSealTo(who)) return BAD
    const ended = await over(sheetId, invite)
    if (ended) return ended
    await engine.localDb.put(key, { identity: who, node })
    return list(sheetId, invite, who, name)
  }

  // Why nobody new gets in with this invite, or null.
  async function over (sheetId, invite) {
    if (await get(sheetId, 'invite-used/' + invite.inviteId)) return USED
    return now() > m.inviteEnds(invite) ? EXPIRED : null
  }

  // `member` does not depend on the invite, so when two of the owner's devices
  // used one while apart, both people are listed.
  async function list (sheetId, invite, who, name, device = null) {
    const owner = engine.identity
    await engine.append(sheetId, [
      m.memberOp({ sheetId, owner, identity: who, role: invite.role, name }),
      ...(device ? [m.admitOp({ device })] : []),
      m.cancelOp({ sheetId, owner, inviteId: invite.inviteId })
    ])
    await engine.bases.get(sheetId).update()
    return await listed(sheetId, who) ? null : USED
  }

  async function takeClaim (sheetId, msg, node = null) {
    const base = engine.bases.get(sheetId)
    if (!base || !base.writable) return
    const { claim, device } = msg
    if (!claim || !device || typeof claim.inviteId !== 'string' || !m.isKey(claim.writerKey)) return
    const last = recentlyAppended.get(claim.inviteId)
    if (last && now() - last < 30000) return
    const invite = await get(sheetId, 'invite/' + claim.inviteId)
    if (!invite || invite.invitePub !== claim.invitePub) return
    // Listed by letInOld: only their device is still to be added.
    if (await listed(sheetId, claim.identity)) return takeDevice(sheetId, { device }, node)
    if (await get(sheetId, 'invite-used/' + claim.inviteId)) return
    if (now() > m.inviteEnds(invite)) return
    if (!verifyValueWithSigner(claim, 'invitePub') || !verifyValueWithSigner(device, 'identity')) return
    const me = await get(sheetId, 'member/' + hex(engine.identity.publicKey))
    if (!me || (me.role !== 'owner' && me.role !== 'editor')) return
    recentlyAppended.set(claim.inviteId, now())
    log('inviteUse ' + claim.inviteId.slice(0, 8))
    await engine.append(sheetId, { type: 'inviteUse', claim, device })
  }

  // A member's new device (after a move) asks to be admitted.
  async function takeDevice (sheetId, msg, node = null) {
    const base = engine.bases.get(sheetId)
    if (!base || !base.writable) return
    const d = msg.device
    if (!d || d.purpose !== m.P.device || d.sheetId !== sheetId || !verifyValueWithSigner(d, 'identity')) return
    const key = 'device:' + d.writerKey
    const last = recentlyAppended.get(key)
    if (last && now() - last < 30000) return
    if (await get(sheetId, 'device/' + d.writerKey)) return
    if (!(await get(sheetId, 'member/' + d.identity))) return
    if (await isRemovedDevice(sheetId, { identity: d.identity, writerKey: d.writerKey, node })) {
      log('refused removed device ' + d.writerKey.slice(0, 6) + ' for ' + sheetId.slice(0, 6))
      return
    }
    const me = await get(sheetId, 'member/' + hex(engine.identity.publicKey))
    if (!me || (me.role !== 'owner' && me.role !== 'editor')) return
    recentlyAppended.set(key, now())
    await engine.append(sheetId, m.admitOp({ device: d }))
  }

  // A request to be let in that came through the keyring on a seeder
  // (keyringSync.js; proposals/2026-12-08-edit-access-via-seeder.md): the same
  // checks as one heard live.
  function admitDevice (sheetId, device) {
    return takeDevice(sheetId, { device })
  }

  // Send a message to every peer reachable for a sheet.
  function sendToMembers (sheetId, msg) {
    for (const mux of muxes) {
      const id = b4a.from(sheetId)
      let ch = null
      for (const c of mux) if (c.protocol === PROTOCOL && b4a.equals(c.id, id)) ch = c
      if (!ch) ch = openChannel(mux, sheetId)
      if (ch && ch.opened && ch.msg) ch.msg.send(msg)
    }
  }

  function sendDevice (sheetId, device) {
    sendToMembers(sheetId, { t: 'device', device })
  }

  // --- joiner side -----------------------------------------------------------

  function requestFor (sheetId, j) {
    const { inviteId, seed } = j.link
    const identity = engine.identity
    const node = engine.swarm.keyPair.publicKey
    // The key openBase will write with, known before the file is open.
    const writerKey = m.derivedWriterKey(identity.secretKey.subarray(0, 32), node, sheetId, engine.store.manifestVersion)
    return {
      t: 'request',
      inviteId,
      identity: hex(identity.publicKey),
      name: j.name,
      proof: m.requestProof({ sheetId, inviteId, seed, identity }),
      ...m.claimFor({ sheetId, inviteId, seed, identity, writerKey, name: j.name }),
      here: m.hereFor({ sheetId, inviteId, identity, node: hex(node) })
    }
  }

  async function persist (sheetId, j) {
    await engine.localDb.put('joins:pending:' + sheetId, { link: j.raw, name: j.name, welcomed: !!j.welcome, startedAt: j.startedAt })
  }

  async function start (rawLink, { name = '' } = {}) {
    const link = m.parseInviteLink(rawLink)
    const sheetId = link.sheetId
    if (await engine.localDb.get('groups:joined:' + sheetId) && !(await engine.localDb.get('joins:pending:' + sheetId))) {
      throw new Error('You already have this file')
    }
    if (joins.has(sheetId)) return { sheetId }
    // Invited back after removing the sheet from this device: allow it.
    await engine.localDb.del('removed:' + sheetId)
    const j = { raw: rawLink, link, name: m.cleanName(name), welcome: null, channels: new Set(), timer: null, done: false, claimMsg: null, startedAt: now() }
    joins.set(sheetId, j)
    await persist(sheetId, j)
    lookFor(sheetId, j)
    for (const mux of muxes) openChannel(mux, sheetId)
    emit('join:progress', { sheetId, stage: 'looking' })
    return { sheetId }
  }

  // Resume joins that were in flight when the app last stopped.
  async function resume () {
    for await (const { key, value } of engine.localDb.createReadStream({ gt: 'joins:pending:', lt: 'joins:pending:~' })) {
      const sheetId = key.slice('joins:pending:'.length)
      if (joins.has(sheetId) || !value || !value.link) continue
      let link
      try { link = m.parseInviteLink(value.link) } catch { await engine.localDb.del(key); continue }
      const j = { raw: value.link, link, name: value.name || '', welcome: value.welcomed && engine.bases.get(sheetId) ? {} : null, channels: new Set(), timer: null, done: false, claimMsg: null, startedAt: value.startedAt || now() }
      if (!value.startedAt) await persist(sheetId, j)
      if (!j.welcome && now() - j.startedAt > GIVE_UP_MS) {
        await engine.localDb.del(key)
        log('gave up joining ' + sheetId.slice(0, 6))
        emit('join:gaveUp', { sheetId })
        continue
      }
      joins.set(sheetId, j)
      lookFor(sheetId, j)
      for (const mux of muxes) openChannel(mux, sheetId)
      if (j.welcome && engine.bases.get(sheetId)) startClaiming(sheetId, j)
    }
  }

  function lookFor (sheetId, j) {
    const discovery = engine.swarm.join(topicForKey(j.link.groupKey), { server: false, client: true })
    let n = 0
    const again = () => {
      if (j.done || j.claimMsg) return
      discovery.refresh({ server: false, client: true }).catch(() => {})
      // A member that had not set up its listener yet rejects our channel,
      // and nothing reopens it on that connection. Try again.
      if (!j.welcome) for (const mux of muxes) openChannel(mux, sheetId)
      if (!j.welcome) for (const ch of j.channels) ch.msg.send(requestFor(sheetId, j))
      j.lookup = setTimeout(again, LOOKUP_EVERY_MS[Math.min(n++, LOOKUP_EVERY_MS.length - 1)])
      if (j.lookup.unref) j.lookup.unref()
    }
    j.lookup = setTimeout(again, LOOKUP_EVERY_MS[n++])
    if (j.lookup.unref) j.lookup.unref()
  }

  async function openBase (sheetId, j) {
    if (!engine.bases.get(sheetId)) {
      const w = j.welcome
      const inviteKey = defaultEncodeInvite({ groupId: sheetId, groupKey: w.groupKey, encryptionKey: w.encryptionKey, bootstrap: w.bootstrap, name: w.name })
      await engine.joinGroup({ inviteKey, derivedWriter: true })
    }
    addSheet(sheetId)
    startClaiming(sheetId, j)
  }

  function startClaiming (sheetId, j) {
    const base = engine.bases.get(sheetId)
    const { claim, device } = m.claimFor({ sheetId, inviteId: j.link.inviteId, seed: j.link.seed, identity: engine.identity, writerKey: hex(base.local.key), name: j.name })
    j.claimMsg = { t: 'claim', claim, device }
    const tick = async () => {
      if (j.done) return
      try {
        await base.update()
        if (await get(sheetId, 'member/' + hex(engine.identity.publicKey))) return finish(sheetId, j)
      } catch {}
      for (const ch of j.channels) ch.msg.send(j.claimMsg)
      for (const mux of muxes) openChannel(mux, sheetId)
    }
    j.timer = setInterval(tick, CLAIM_RESEND_MS)
    if (j.timer.unref) j.timer.unref()
    tick()
  }

  async function finish (sheetId, j) {
    if (j.done) return
    j.done = true
    clearInterval(j.timer)
    clearTimeout(j.lookup)
    for (const ch of j.channels) { try { ch.close() } catch {} }
    joins.delete(sheetId)
    await engine.localDb.del('joins:pending:' + sheetId)
    onAdded(sheetId)
    emit('sheet:joined', { sheetId })
  }

  function pending () {
    return [...joins.entries()].map(([sheetId, j]) => ({ sheetId, kind: (j.welcome && j.welcome.kind) || j.link.kind || 'sheet', stage: j.welcome ? 'claiming' : 'looking', role: j.link.role, reason: j.reason || undefined, startedAt: j.startedAt }))
  }

  // Stop a join. Returns whether keys had arrived, in which case the caller
  // also removes the half-opened sheet.
  async function cancel (sheetId) {
    const j = joins.get(sheetId)
    if (j) {
      j.done = true
      clearInterval(j.timer)
      clearTimeout(j.lookup)
      for (const ch of j.channels) { try { ch.close() } catch {} }
      joins.delete(sheetId)
      if (!engine.bases.get(sheetId)) {
        try { await engine.swarm.leave(topicForKey(j.link.groupKey)) } catch {}
      }
    }
    await engine.localDb.del('joins:pending:' + sheetId)
    log('stopped joining ' + sheetId.slice(0, 6))
    return { welcomed: !!(j && j.welcome) }
  }

  function close () {
    for (const j of joins.values()) { clearInterval(j.timer); clearTimeout(j.lookup) }
  }

  return { onConnection, addSheet, start, resume, pending, cancel, close, sendDevice, sendToMembers, admitDevice }
}

module.exports = { createJoinService, PROTOCOL }
