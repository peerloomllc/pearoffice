// Linking a person's devices (proposals/2026-10-03-device-linking.md).
//
//   A (has the identity)            B (new, no sheets)
//   start(): link + topic           join(link): topic, talk only to key `a`
//               <- hello { deviceKey, name, proof signed with the link secret }
//   ready { nonce } ->
//   both show the same number (linkNumber), and A asks the person
//   welcome { root, name, sheets, seeders } -> only after Link on A
//                                   store identity, ask the shell to restart
//   after the restart B opens each sheet and asks to be admitted (moves.js).
//
// The recovery phrase is the identity's root as 12 words (src/shared/phrase.js);
// the root is `phrase:root` in localDb and the identity is derived from it.

const Protomux = require('protomux')
const c = require('compact-encoding')
const b4a = require('b4a')
const sodium = require('sodium-universal')
const { signValue, verifyValueWithSigner } = require('@peerloom/core/records')
const { identityFromRoot, rootToPhrase, phraseToRoot } = require('../shared/phrase')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const { inviteKeyPair, cleanName, checkAvatar } = require('./membership')
const { cleanRemovedDevices } = require('./devices')

const PROTOCOL = 'pearoffice/link/2'
const NAMESPACE = 'pearoffice/link/v1'
const PURPOSE = 'pearoffice/link/v2'
const NUMBER = 'pearoffice/link/number'
const LINK_WINDOW_MS = 5 * 60 * 1000
const EXPIRED = 'This link has expired. Make a new one on your other device.'
const hex = (buf) => b4a.toString(buf, 'hex')

function b64url (buf) {
  return b4a.toString(buf, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function fromB64url (s) {
  return b4a.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}

function linkTopic (rv) {
  const out = b4a.alloc(32)
  sodium.crypto_generichash(out, b4a.concat([b4a.from(NAMESPACE), rv]))
  return out
}

// The six digits both devices show: from the link's secret, both devices' keys
// and what A chose for this device.
function linkNumber (secret, deviceA, deviceB, nonce) {
  const out = b4a.alloc(32)
  sodium.crypto_generichash(out, b4a.concat([b4a.from(NUMBER), deviceA, deviceB, nonce]), secret)
  return String(b4a.readUInt32LE(out, 0) % 1000000).padStart(6, '0')
}

function parseLink (link) {
  const m = /^pearoffice:\/\/link\?(.+)$/.exec(String(link).trim())
  if (!m) throw new Error('That is not a PearOffice device link')
  const q = new URLSearchParams(m[1])
  if (q.get('v') === '1') throw new Error('Update PearOffice on your other device, then make a new link there.')
  if (q.get('v') !== '2') throw new Error('This link needs a newer version of PearOffice')
  const rv = fromB64url(q.get('rv') || '')
  const secret = fromB64url(q.get('k') || '')
  const a = q.get('a') || ''
  if (rv.length !== 32 || secret.length !== 32 || !/^[0-9a-f]{64}$/.test(a)) throw new Error('This device link is damaged')
  return { rv, secret, deviceA: b4a.from(a, 'hex') }
}

// HAS_FILES starts the error when the device already has files: the UI then
// offers to remove them from this device and try again with `replace`.
const HAS_FILES = 'This device already has files.'

// removeFiles: removes every file from this device (deleting.js removeLocal),
// for taking on another identity on a device that was already in use.
function createLinking ({ engine, getDevices = () => null, removeFiles = async () => {}, log = () => {}, now = () => Date.now() }) {
  let active = null // A's open link: { rv, secret, topic, pub, expiresAt, used, timer, ask }
  let waiting = null // B's join until A has answered: stops it early (cancel)
  let number = null // B: the number to compare, while A asks
  let joined = false // B has the identity and needs the restart

  async function hasSheets () {
    for await (const _ of engine.localDb.createReadStream({ gt: 'groups:joined:', lt: 'groups:joined:~', limit: 1 })) return true
    return false
  }

  async function memberships () {
    const out = []
    for await (const { value } of engine.localDb.createReadStream({ gt: 'groups:joined:', lt: 'groups:joined:~' })) {
      if (!value || !value.encryptionKey) continue
      const moved = (await engine.localDb.get('moves:' + value.groupId))?.value
      if (moved) continue // a frozen copy; its replacement is listed itself
      out.push({ sheetId: value.groupId, groupKey: value.groupKey, encryptionKey: value.encryptionKey, bootstrap: value.bootstrap, name: value.name || '' })
    }
    return out
  }

  // --- A: hand the identity to a new device -------------------------------

  async function start () {
    close()
    const rv = b4a.alloc(32)
    const secret = b4a.alloc(32)
    sodium.randombytes_buf(rv)
    sodium.randombytes_buf(secret)
    const topic = linkTopic(rv)
    const mine = { rv, secret, topic, pub: hex(inviteKeyPair(secret).publicKey), expiresAt: now() + LINK_WINDOW_MS, used: false, ask: null }
    active = mine
    // Timers close only this link, never a newer one.
    active.timer = setTimeout(() => { close(mine, EXPIRED); engine.emit('link:closed', {}) }, LINK_WINDOW_MS)
    if (active.timer.unref) active.timer.unref()
    engine.swarm.join(topic, { server: true, client: false })
    for (const conn of engine.swarm.connections) listen(conn)
    const link = 'pearoffice://link?' + new URLSearchParams({ rv: b64url(rv), k: b64url(secret), a: hex(engine.swarm.keyPair.publicKey), v: '2' }).toString()
    return { link, expiresAt: active.expiresAt }
  }

  function listen (conn) {
    if (!active) return
    const rv = active.rv
    Protomux.from(conn).pair({ protocol: PROTOCOL, id: rv }, () => answer(conn, rv))
  }

  function answer (conn, rv) {
    // The channel or this device's connection is gone: nothing to ask any more.
    const onclose = () => { if (active && active.ask && active.ask.ch === ch) dropAsk() }
    const ch = Protomux.from(conn).createChannel({ protocol: PROTOCOL, id: rv, onclose })
    if (!ch) return
    const msg = ch.addMessage({
      encoding: c.json,
      onmessage: async (m) => {
        const no = (reason) => msg.send({ t: 'no', reason })
        if (!m || m.t !== 'hello') return
        const root = await rootHere()
        if (ch.closed) return
        if (!active || !b4a.equals(active.rv, rv)) return no('This link has been closed. Make a new one on your other device.')
        if (now() > active.expiresAt) return no(EXPIRED)
        const p = m.proof
        const deviceKey = hex(conn.remotePublicKey)
        if (!p || p.purpose !== PURPOSE || p.rv !== hex(rv) || p.pub !== active.pub || p.deviceKey !== deviceKey || !verifyValueWithSigner(p, 'pub')) {
          return no('This link does not check out.')
        }
        // One device at a time. The same one may come back on a new connection.
        if (active.used || (active.ask && active.ask.deviceKey !== deviceKey)) return no('This link has already been used.')
        if (!root) return no('This device has no recovery phrase to pass on. It was set up by an older test version of PearOffice.')
        dropAsk()
        const nonce = b4a.alloc(32)
        sodium.randombytes_buf(nonce)
        active.ask = {
          id: hex(nonce).slice(0, 16),
          deviceKey,
          name: cleanName(m.name).slice(0, 40),
          number: linkNumber(active.secret, engine.swarm.keyPair.publicKey, conn.remotePublicKey, nonce),
          ch,
          msg
        }
        msg.send({ t: 'ready', nonce: hex(nonce) })
        engine.emit('link:ask', askNow())
      }
    })
    ch.open()
  }

  // The open question, for the UI.
  function askNow () {
    if (!active || !active.ask) return null
    const { id, name, number } = active.ask
    return { id, name, number }
  }

  function dropAsk () {
    if (!active || !active.ask) return
    const { id } = active.ask
    active.ask = null
    engine.emit('link:askGone', { id })
  }

  // The person's answer to the question. Only a yes hands anything over; a no
  // closes the link for good. ok: false when that device is not waiting any more.
  async function decide (id, yes) {
    const link = active
    const ask = link && link.ask
    if (!ask || ask.id !== id) return { ok: false }
    if (!yes) {
      close(link, 'Your other device did not link. Nothing was shared.')
      engine.emit('link:closed', {})
      return { ok: true }
    }
    link.used = true
    link.ask = null
    const root = await rootHere()
    const profile = (await engine.localDb.get('profile'))?.value
    const seeders = []
    for await (const { value } of engine.localDb.createReadStream({ gt: 'seeders:', lt: 'seeders:~' })) seeders.push(value.seederKey)
    const sheets = await memberships()
    if (!root || ask.ch.closed) {
      link.used = false
      return { ok: false }
    }
    const removedDevices = getDevices() ? await getDevices().unremove(ask.deviceKey) : {}
    if (getDevices()) await getDevices().remember(ask.deviceKey)
    log('linking a device ' + ask.deviceKey.slice(0, 8))
    ask.msg.send({ t: 'welcome', root: hex(root), name: profile ? profile.name : '', profile: profile || null, sheets, seeders, removedDevices, senderDeviceKey: hex(engine.swarm.keyPair.publicKey) })
    engine.emit('link:done', { deviceKey: ask.deviceKey })
    setTimeout(() => close(link), 2000)
    return { ok: true }
  }

  // Close the open link (or only `which`, if given and still open). `reason`
  // is for the device that waits for an answer.
  function close (which, reason = 'This link has been closed. Make a new one on your other device.') {
    if (!which && waiting) waiting(new Error('Linking was cancelled'))
    if (!active || (which && which !== active)) return
    clearTimeout(active.timer)
    if (active.ask) { active.ask.msg.send({ t: 'no', reason }); dropAsk() }
    engine.swarm.leave(active.topic).catch(() => {})
    active = null
  }

  // --- B: take on the identity ---------------------------------------------

  // replace: the device's own files are removed first, but only once the
  // other device has answered, so a link that fails costs nothing.
  function join (link, { timeoutMs = 120000, replace = false } = {}) {
    const { rv, secret, deviceA } = parseLink(link)
    if (waiting) waiting(new Error('Linking was cancelled'))
    return (async () => {
      if (!replace && await hasSheets()) throw new Error(HAS_FILES + ' Linking replaces its identity, so its files must be removed from it first.')
      const self = getDevices() ? await getDevices().self() : null
      const welcome = await new Promise((resolve, reject) => {
        const swarm = engine.swarm
        const topic = linkTopic(rv)
        let done = false
        const channels = []
        const finish = (err, value) => {
          if (done) return
          done = true
          if (waiting === finish) waiting = null
          showNumber(null)
          clearTimeout(timer)
          clearInterval(again)
          // Close our channels, so a later attempt on the same connection can
          // open a fresh one.
          for (const ch of channels) { try { ch.close() } catch {} }
          swarm.off('connection', onConnection)
          swarm.leave(topic).catch(() => {})
          if (err) reject(err); else resolve(value)
        }
        const onConnection = (conn) => {
          if (!conn.remotePublicKey || !b4a.equals(conn.remotePublicKey, deviceA)) return
          const kp = inviteKeyPair(secret)
          const proof = signValue({ purpose: PURPOSE, rv: hex(rv), pub: hex(kp.publicKey), deviceKey: hex(swarm.keyPair.publicKey) }, kp.secretKey)
          let ready = false // the number is shown, the other device asks
          const ch = Protomux.from(conn).createChannel({
            protocol: PROTOCOL,
            id: rv,
            onopen: () => msg.send({ t: 'hello', deviceKey: hex(swarm.keyPair.publicKey), name: self ? self.name : '', proof }),
            // Lost while it asked: look for it again.
            onclose: () => { if (ready && !done) { showNumber(null); look() } }
          })
          if (!ch) return
          channels.push(ch)
          const msg = ch.addMessage({
            encoding: c.json,
            onmessage: (m) => {
              if (m && m.t === 'ready' && /^[0-9a-f]{64}$/.test(m.nonce)) {
                // From here the person decides; the other device ends it
                // when its link runs out.
                ready = true
                clearTimeout(timer)
                showNumber(linkNumber(secret, deviceA, swarm.keyPair.publicKey, b4a.from(m.nonce, 'hex')))
              } else if (m && m.t === 'welcome' && ready) finish(null, m)
              else if (m && m.t === 'no') finish(new Error(m.reason || 'The other device refused'))
            }
          })
          ch.open()
        }
        waiting = finish
        let timer = null
        const look = () => {
          clearTimeout(timer)
          timer = setTimeout(() => finish(new Error('Could not reach your other device. Open PearOffice on it, stay on the screen with the link and try again.')), timeoutMs)
        }
        look()
        swarm.on('connection', onConnection)
        for (const conn of swarm.connections) onConnection(conn)
        const discovery = swarm.join(topic, { server: false, client: true })
        const again = setInterval(() => discovery.refresh({ server: false, client: true }).catch(() => {}), 4000)
      })
      if (replace) await removeFiles()
      await adopt(welcome)
      joined = true
      engine.emit('link:joined', {})
      return { restart: true, sheets: welcome.sheets.length }
    })()
  }

  function showNumber (n) {
    if (number === n) return
    number = n
    engine.emit('link:number', { number })
  }

  // For a page that was loaded again meanwhile: the open question (A), the
  // number (B) and whether the restart after linking is still to come (B).
  function status () {
    return { ask: askNow(), number, joined }
  }

  // Stop a join until the other device has answered. One that has its
  // answer goes on to take the identity.
  function cancel () {
    if (waiting) waiting(new Error('Linking was cancelled'))
    return { ok: true }
  }

  // Store the identity and what comes with it; the sheets open after the
  // worklet restarts with the new identity.
  async function adopt (welcome) {
    if (typeof welcome.root !== 'string') throw new Error('The other device needs an update to link')
    const root = b4a.from(welcome.root, 'hex')
    if (root.length !== 16) throw new Error('The other device sent a damaged identity')
    await replaceIdentity(root)
    const profile = { name: cleanName(welcome.name), nameAt: 0, avatar: null, avatarAt: 0 }
    const p = welcome.profile
    if (p && typeof p === 'object') {
      if (typeof p.nameAt === 'number') profile.nameAt = p.nameAt
      if (p.avatar && checkAvatar(p.avatar)) {
        profile.avatar = { data: p.avatar.data, mime: p.avatar.mime, hash: p.avatar.hash }
        profile.avatarAt = typeof p.avatarAt === 'number' ? p.avatarAt : 0
      }
    }
    if (profile.name || profile.avatar) await engine.localDb.put('profile', profile)
    for (const key of welcome.seeders || []) {
      if (/^[0-9a-f]{64}$/.test(key)) await engine.localDb.put('seeders:' + key, { seederKey: key, pairedAt: Date.now() })
    }
    for (const [k, rec] of Object.entries(cleanRemovedDevices(welcome.removedDevices))) {
      await engine.localDb.put('deviceRemoved:' + k, rec)
    }
    if (typeof welcome.senderDeviceKey === 'string' && /^[0-9a-f]{64}$/.test(welcome.senderDeviceKey)) {
      await engine.localDb.put('deviceKnown:' + welcome.senderDeviceKey, { at: now() })
    }
    await engine.localDb.put('link:pending', { sheets: welcome.sheets || [] })
  }

  async function replaceIdentity (root) {
    const id = identityFromRoot(root)
    await engine.localDb.put('phrase:root', { root: hex(root) })
    await engine.localDb.put('identity', { publicKey: hex(id.publicKey), secretKey: hex(id.secretKey), createdAt: Date.now() })
    // Clear old identity's removed-device and linked-device records before adopting or restoring.
    const oldRemoved = []
    for await (const { key } of engine.localDb.createReadStream({ gt: 'deviceRemoved:', lt: 'deviceRemoved:~' })) oldRemoved.push(key)
    for (const key of oldRemoved) await engine.localDb.del(key)
    const oldDevs = []
    for await (const { key } of engine.localDb.createReadStream({ gt: 'deviceKnown:', lt: 'deviceKnown:~' })) oldDevs.push(key)
    for (const key of oldDevs) await engine.localDb.del(key)
    // The last keyring this device wrote belongs to the old identity: never
    // merge its files or seeders into the new one's (keyringSync.js).
    await engine.localDb.del('keyring:local')
    await engine.localDb.del('restore:status')
  }

  // The root, if it is this identity's (an identity from before 12-word
  // phrases has none).
  async function rootHere () {
    const v = (await engine.localDb.get('phrase:root'))?.value
    if (!v || typeof v.root !== 'string') return null
    const root = b4a.from(v.root, 'hex')
    if (root.length !== 16 || !b4a.equals(identityFromRoot(root).publicKey, engine.identity.publicKey)) return null
    return root
  }

  // After a restart: open the sheets that came with a link. Admission into
  // each is then requested by moves.resume (any sheet without this device).
  async function resume () {
    const pending = (await engine.localDb.get('link:pending'))?.value
    if (!pending) return
    for (const s of pending.sheets) {
      if (engine.bases.get(s.sheetId)) continue
      try {
        await engine.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: s.sheetId, groupKey: s.groupKey, encryptionKey: s.encryptionKey, bootstrap: s.bootstrap, name: s.name }), derivedWriter: true })
        // The UI loaded before this ran; tell it the sheet is here.
        engine.emit('sheet:joined', { sheetId: s.sheetId })
      } catch (e) { log('link: could not open ' + s.sheetId.slice(0, 8) + ': ' + e.message) }
    }
    await engine.localDb.del('link:pending')
  }

  // --- recovery phrase -------------------------------------------------------

  async function phrase () {
    const root = await rootHere()
    if (!root) throw new Error('This identity has no recovery phrase. It was set up by an older test version of PearOffice; start fresh to get one.')
    return rootToPhrase(root)
  }

  async function restore (words, { replace = false } = {}) {
    const root = phraseToRoot(words) // a bad phrase throws before anything is removed
    if (await hasSheets()) {
      if (!replace) throw new Error(HAS_FILES + ' Restoring replaces its identity, so its files must be removed from it first.')
      await removeFiles()
    }
    await replaceIdentity(root)
    // After the restart, restoring.js brings the files back from the seeders.
    await engine.localDb.put('restore:pending', { at: Date.now() })
    // They have just typed the phrase: no reminder to write it down.
    await engine.localDb.put('phraseNudged', { at: Date.now() })
    return { restart: true }
  }

  return { start, decide, join, status, cancel, listen, close, resume, phrase, restore }
}

module.exports = { createLinking, parseLink, linkTopic, HAS_FILES }
