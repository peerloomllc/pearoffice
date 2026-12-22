// A whole file as several Yjs updates. One change holds about 11 MB at most
// (yOps.js), and a bigger file has to fit when it moves to fresh keys, is
// tidied up or is made from a template. Each piece is an ordinary update that
// needs only the ones before it, so every build applies them like any edits,
// and together they leave exactly the same document.

const Y = require('yjs')
const encoding = require('lib0/encoding')

const PIECE_BYTES = 4 * 1024 * 1024

function varUint (out, n) {
  while (n > 127) { out.push(128 | (n % 128)); n = Math.floor(n / 128) }
  out.push(n)
}

// Yjs's update format (v1): how many clients, for each its structs in clock
// order, then the delete set.
function encode (clients, deleted) {
  const chunks = []
  const nums = (...list) => { const out = []; for (const n of list) varUint(out, n); chunks.push(Uint8Array.from(out)) }
  nums(clients.size)
  for (const [client, c] of [...clients].sort((a, b) => b[0] - a[0])) {
    nums(c.count, client, c.clock)
    chunks.push(c.encoder.toUint8Array())
  }
  nums(deleted.size)
  for (const [client, list] of deleted) nums(client, list.length, ...list.flatMap((d) => [d.clock, d.len]))
  const out = new Uint8Array(chunks.reduce((n, x) => n + x.byteLength, 0))
  let at = 0
  for (const x of chunks) { out.set(x, at); at += x.byteLength }
  return out
}

function splitUpdate (update, max = PIECE_BYTES) {
  if (update.byteLength <= max) return [update]
  let { structs, ds } = Y.decodeUpdate(update)
  const queues = new Map() // client -> { list, i, clock: the first not yet placed }
  for (const s of structs) {
    if (!queues.has(s.id.client)) queues.set(s.id.client, { list: [], i: 0, clock: s.id.clock })
    queues.get(s.id.client).list.push(s)
  }
  const pieces = []
  let piece = new Map()
  let size = 0
  const flush = (deleted = new Map()) => { pieces.push(encode(piece, deleted)); piece = new Map(); size = 0 }
  // Placed already, or not in this update: whoever gets it has it.
  const placed = (id) => { const q = id && queues.get(id.client); return !q || id.clock < q.clock }
  const ready = (s) => placed(s.origin) && placed(s.rightOrigin) && (!s.parent || typeof s.parent !== 'object' || placed(s.parent))
  const place = (q) => {
    const s = q.list[q.i++]
    if (!piece.has(s.id.client)) piece.set(s.id.client, { clock: s.id.clock, count: 0, encoder: new Y.UpdateEncoderV1() })
    const c = piece.get(s.id.client)
    const before = encoding.length(c.encoder.restEncoder)
    s.write(c.encoder, 0)
    c.count++
    size += encoding.length(c.encoder.restEncoder) - before
    q.clock = s.id.clock + s.length
    q.list[q.i - 1] = null // not needed again: a phone has little memory
    // One struct can take it past `max`: that is far below what a change holds.
    if (size >= max) flush()
  }
  let left = structs.length
  structs = null
  while (left) {
    const before = left
    for (const q of queues.values()) while (q.i < q.list.length && ready(q.list[q.i])) { place(q); left-- }
    // Waiting on something this device never got: send it as it is, and Yjs
    // keeps it until the rest arrives.
    if (left === before) { place([...queues.values()].find((q) => q.i < q.list.length)); left-- }
  }
  // What was deleted, last: by then everything it names is there.
  flush(ds.clients)
  return pieces
}

module.exports = { splitUpdate, PIECE_BYTES }
