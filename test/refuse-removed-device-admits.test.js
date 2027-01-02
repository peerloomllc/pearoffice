// Refusing admits from removed devices (proposals/2027-01-01-refuse-removed-device-admits.md,
// GitHub #334): your own devices refuse `admit` and `letIn` requests from a
// device marked removed in `removedDevices`, while leaving other identities
// and re-linked devices alone.

const test = require('node:test')
const assert = require('node:assert/strict')
const Hyperswarm = require('hyperswarm')
const Protomux = require('protomux')
const c = require('compact-encoding')
const b4a = require('b4a')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { topicForKey } = require('@peerloom/core/swarm')
const { createSheetEngine } = require('../src/worklet/engine')
const m = require('../src/worklet/membership')
const { PROTOCOL } = require('../src/worklet/join')
const { tmpDir, cleanup, waitFor, call } = require('./helpers')
const { keyPair } = require('./support/rawJoiner')

const hex = (buf) => b4a.toString(buf, 'hex')
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function connectJoin (t, link, bootstrap) {
  const swarm = new Hyperswarm({ bootstrap })
  const channels = new Set()
  const got = []
  t.after(() => swarm.destroy())
  swarm.on('connection', (conn) => {
    conn.on('error', () => {})
    const mux = Protomux.from(conn)
    const open = () => {
      if (conn.destroyed) return
      const ch = mux.createChannel({
        protocol: PROTOCOL,
        id: b4a.from(link.sheetId),
        onopen: () => channels.add(ch),
        onclose: () => { channels.delete(ch); setTimeout(open, 200) }
      })
      if (!ch) return
      ch.msg = ch.addMessage({ encoding: c.json, onmessage: (msg) => { if (msg.t === 'welcome' || msg.t === 'reject') got.push(msg) } })
      ch.open()
    }
    open()
  })
  const discovery = swarm.join(topicForKey(link.groupKey), { server: false, client: true })
  const again = setInterval(() => { if (!channels.size) discovery.refresh({ server: false, client: true }).catch(() => {}) }, 1000)
  t.after(() => clearInterval(again))
  const send = (msg) => { for (const ch of channels) ch.msg.send(msg) }
  const ready = () => waitFor('join channel open', () => channels.size > 0, { timeout: 20000 })
  const ask = async (msg, ms = 4000) => {
    await ready()
    got.length = 0
    send(msg)
    for (const end = Date.now() + ms; Date.now() < end && !got.length;) await pause(20)
    return got[0] || null
  }
  return { swarm, send, ready, ask, node: hex(swarm.keyPair.publicKey) }
}

function makeRequest ({ link, identity, node, writerKey, old = false }) {
  const { sheetId, inviteId, seed } = link
  const msg = { t: 'request', inviteId, identity: hex(identity.publicKey), name: 'Dev', proof: m.requestProof({ sheetId, inviteId, seed, identity }) }
  if (old) return msg
  return { ...msg, ...m.claimFor({ sheetId, inviteId, seed, identity, writerKey, name: 'Dev' }), here: m.hereFor({ sheetId, inviteId, identity, node }) }
}

test('refuses admits and welcomes from removed devices', { timeout: 90000 }, async (t) => {
  const testnet = await createTestnet(3)
  const { bootstrap } = testnet
  const engines = []
  t.after(async () => {
    for (const e of engines) { try { await e.close() } catch {} }
    await testnet.destroy()
    cleanup()
  })

  const owner = createSheetEngine({
    corestore: new Corestore(tmpDir()),
    createSwarm: ({ keyPair: kp }) => new Hyperswarm({ keyPair: kp, bootstrap })
  })
  engines.push(owner)
  await owner.init({})
  await call(owner, 'app:setName', { name: 'Olive' })

  const { sheetId } = await call(owner, 'sheet:create', { title: 'Shared' })
  const base = owner.bases.get(sheetId)
  const rawLink = (await call(owner, 'file:invite', { sheetId, role: 'editor' })).link
  const link = m.parseInviteLink(rawLink)

  const removedPeer = connectJoin(t, link, bootstrap)
  const otherConn = connectJoin(t, link, bootstrap)
  await Promise.all([removedPeer.ready(), otherConn.ready()])

  const removedDeviceKey = removedPeer.node
  await owner.devices.remove(removedDeviceKey)

  const seed = owner.identity.secretKey.subarray(0, 32)
  const derivedWk = m.derivedWriterKey(seed, removedDeviceKey, sheetId, owner.store.manifestVersion)
  const derivedProof = m.deviceProof({ sheetId, identity: owner.identity, writerKey: derivedWk })
  const legacyWk = hex(keyPair().publicKey)
  const legacyProof = m.deviceProof({ sheetId, identity: owner.identity, writerKey: legacyWk })

  // 1. Keyring admit with derived writer key is refused.
  await owner.join.admitDevice(sheetId, derivedProof)
  await base.update()
  assert.equal(await base.view.get('device/' + derivedWk), null, 'keyring admit refused for removed derived writer')

  // 2. Live device message with derived writer key is refused even on another connection.
  otherConn.send({ t: 'device', device: derivedProof })

  // 3. Live device message with a random legacy writer key is refused by connection key.
  removedPeer.send({ t: 'device', device: legacyProof })

  // 4. letIn and letInOld refuse to send welcome to a removed device of your own identity.
  const newAsk = await removedPeer.ask(makeRequest({ link, identity: owner.identity, node: removedDeviceKey, writerKey: derivedWk }))
  assert.equal(newAsk?.t, 'reject', 'letIn rejects removed device')
  assert.match(newAsk.reason, /does not work any more/)

  const oldAsk = await removedPeer.ask(makeRequest({ link, identity: owner.identity, node: removedDeviceKey, writerKey: legacyWk, old: true }))
  assert.equal(oldAsk?.t, 'reject', 'letInOld rejects removed device')
  assert.match(oldAsk.reason, /does not work any more/)

  await pause(500)
  await base.update()
  assert.equal(await base.view.get('device/' + derivedWk), null, 'live derived writer refused')
  assert.equal(await base.view.get('device/' + legacyWk), null, 'live legacy writer refused by node')

  // 5. Same deviceKey under a different identity (e.g. wiped and restarted) is still accepted.
  const freshId = keyPair()
  const freshWk = hex(keyPair().publicKey)
  const freshWelcome = await removedPeer.ask(makeRequest({ link, identity: freshId, node: removedDeviceKey, writerKey: freshWk }))
  assert.equal(freshWelcome?.t, 'welcome', 'different identity sharing deviceKey is welcomed')
  await waitFor('different identity device admitted', async () => {
    await base.update()
    return !!(await base.view.get('device/' + freshWk))
  }, { timeout: 20000 })

  // 6. Another member's device is unaffected on takeDevice.
  const otherDevWk = hex(keyPair().publicKey)
  await owner.join.admitDevice(sheetId, m.deviceProof({ sheetId, identity: freshId, writerKey: otherDevWk }))
  await base.update()
  assert.ok(await base.view.get('device/' + otherDevWk), 'other member device admitted')

  // 7. Re-linking (removed: false with newer at) lets the device be admitted again.
  await owner.devices.unremove(removedDeviceKey)
  await owner.join.admitDevice(sheetId, derivedProof)
  await base.update()
  assert.ok(await base.view.get('device/' + derivedWk), 'unremoved device admitted again')
})
