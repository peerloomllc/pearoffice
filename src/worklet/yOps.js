// A Yjs update as autobase ops (proposals/2026-10-06-documents.md, step 1).
// Devices skip any op over MAX_UPDATE_BYTES (sheetWire.js), so a bigger
// update (a big paste or import, or a whole file moved to fresh keys) goes
// as parts: `{ type: 'y', data, part: { id, i, n } }`, each with a slice of
// the base64. The apply step keeps the parts until all n have arrived, then
// applies the joined update as one.
//
// Each op says when it was written, `at` in milliseconds, for version
// history (proposals/2026-10-26-version-history.md). Older builds leave it
// out and ignore it.

const b4a = require('b4a')
const sodium = require('sodium-universal')

const PART_CHARS = 512 * 1024 // base64 characters per part, ~384 KB of update
const MAX_PARTS = 64 // the most parts a device accepts (sheetWire.js)
// The apply step stores the joined update as one record, which must fit in
// one Hypercore block (15 MB). Over JOINED_CHARS it is skipped there; this
// device refuses to send anything over SEND_CHARS (~11 MB of update).
const JOINED_CHARS = 15 * 1024 * 1024 - 64 * 1024
const SEND_CHARS = 14 * 1024 * 1024

function yOps (update, at = Date.now()) {
  const data = b4a.toString(update, 'base64')
  if (data.length <= PART_CHARS) return [{ type: 'y', data, at }]
  if (data.length > SEND_CHARS) throw new Error('That change is too big to share (over ' + Math.round(SEND_CHARS * 3 / 4 / 1e6) + ' MB)')
  const n = Math.ceil(data.length / PART_CHARS)
  const idBuf = b4a.alloc(8)
  sodium.randombytes_buf(idBuf)
  const id = b4a.toString(idBuf, 'hex')
  const ops = []
  for (let i = 0; i < n; i++) ops.push({ type: 'y', data: data.slice(i * PART_CHARS, (i + 1) * PART_CHARS), part: { id, i, n }, at })
  return ops
}

module.exports = { yOps, PART_CHARS, MAX_PARTS, JOINED_CHARS, SEND_CHARS }
