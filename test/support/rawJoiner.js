// Speaks the join channel by itself, without the app: sends what a test tells
// it to and keeps the answers. It never says anything after it got the key.

const Hyperswarm = require('hyperswarm')
const Protomux = require('protomux')
const c = require('compact-encoding')
const b4a = require('b4a')
const sodium = require('sodium-universal')
const { topicForKey } = require('@peerloom/core/swarm')
const m = require('../../src/worklet/membership')
const { PROTOCOL } = require('../../src/worklet/join')

const hex = (buf) => b4a.toString(buf, 'hex')

function keyPair () {
  const publicKey = b4a.alloc(32)
  const secretKey = b4a.alloc(64)
  sodium.crypto_sign_keypair(publicKey, secretKey)
  return { publicKey, secretKey }
}

function rawJoiner (t, url, bootstrap) {
  const link = m.parseInviteLink(url)
  const swarm = new Hyperswarm({ bootstrap })
  const me = keyPair()
  const writer = keyPair()
  const channels = new Set()
  const got = []
  t.after(() => swarm.destroy())
  swarm.on('connection', (conn) => {
    conn.on('error', () => {})
    const mux = Protomux.from(conn)
    const open = () => {
      if (conn.destroyed) return
      const ch = mux.createChannel({ protocol: PROTOCOL, id: b4a.from(link.sheetId), onopen: () => channels.add(ch), onclose: () => { channels.delete(ch); setTimeout(open, 300) } })
      if (!ch) return
      ch.msg = ch.addMessage({ encoding: c.json, onmessage: (msg) => { if (msg.t === 'welcome' || msg.t === 'reject') got.push(msg) } })
      ch.open()
    }
    open()
  })
  const discovery = swarm.join(topicForKey(link.groupKey), { server: false, client: true })
  const again = setInterval(() => { if (!channels.size) discovery.refresh({ server: false, client: true }).catch(() => {}) }, 2000)
  t.after(() => clearInterval(again))

  // What an app sends for this link. `old`: without a claim, as 1.1.19 does.
  function request ({ identity = me, node = hex(swarm.keyPair.publicKey), writerKey = hex(writer.publicKey), old = false } = {}) {
    const { sheetId, inviteId, seed } = link
    const msg = { t: 'request', inviteId, identity: hex(identity.publicKey), name: 'Raw', proof: m.requestProof({ sheetId, inviteId, seed, identity }) }
    if (old) return msg
    return { ...msg, ...m.claimFor({ sheetId, inviteId, seed, identity, writerKey, name: 'Raw' }), here: m.hereFor({ sheetId, inviteId, identity, node }) }
  }

  const send = (msg) => { for (const ch of channels) ch.msg.send(msg) }

  // Sends it to every device that is there and returns the first answer, or
  // null when there is none.
  async function ask (msg, ms = 4000) {
    for (let i = 0; i < 150 && !channels.size; i++) await new Promise((resolve) => setTimeout(resolve, 100))
    if (!channels.size) throw new Error('nobody there')
    got.length = 0
    send(msg)
    for (const end = Date.now() + ms; Date.now() < end && !got.length;) await new Promise((resolve) => setTimeout(resolve, 20))
    return got[0] || null
  }

  return { ask, send, request, got, identity: hex(me.publicKey), writer, link, channels }
}

module.exports = { rawJoiner, keyPair }
