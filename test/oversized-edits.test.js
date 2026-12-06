// A joined update must fit in one Hypercore block (15 MB), since the apply
// step stores it as one record. Over that, older builds crashed applying it
// (found 2026-12-05 with a 13.7 MB import). Now this device refuses to send
// one and every device skips one that arrives.

const test = require('node:test')
const assert = require('node:assert/strict')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const { createSheetEngine } = require('../src/worklet/engine')
const { yOps, PART_CHARS, JOINED_CHARS, SEND_CHARS } = require('../src/worklet/yOps')
const { tmpDir, cleanup, call, grid } = require('./helpers')

test('yOps refuses a change too big to store', () => {
  assert.ok(SEND_CHARS < JOINED_CHARS)
  assert.ok(yOps(Buffer.alloc(SEND_CHARS * 3 / 4, 1)).length > 1, 'up to the limit is sent in parts')
  assert.throws(() => yOps(Buffer.alloc(SEND_CHARS * 3 / 4 + 3, 1)), /too big to share/)
})

test('an oversized update from an older build is skipped, not a crash', async (t) => {
  const e = createSheetEngine({ corestore: new Corestore(tmpDir()), createSwarm: () => new Hyperswarm({ bootstrap: [] }) })
  t.after(async () => { try { await e.close() } catch {} cleanup() })
  await e.init({})
  const { sheetId } = await call(e, 'sheet:create', { title: 'T' })
  await call(e, 'sheet:setCell', { sheetId, row: 1, col: 1, input: 'before' })

  // What an older build sent: parts joining to more than one block holds.
  const n = Math.ceil((JOINED_CHARS + 1) / PART_CHARS)
  const id = '0123456789abcdef'
  for (let i = 0; i < n; i++) await e.append(sheetId, { type: 'y', data: 'A'.repeat(PART_CHARS), part: { id, i, n }, at: Date.now() })

  // The file still works and the parts are gone from the view.
  await call(e, 'sheet:setCell', { sheetId, row: 2, col: 1, input: 'after' })
  const g = await grid(e, sheetId)
  assert.equal(g['1,1'], 'before')
  assert.equal(g['2,1'], 'after')
  let left = 0
  for await (const x of e.bases.get(sheetId).view.createReadStream({ gt: 'ypart/', lt: 'ypart/~' })) if (x) left++
  assert.equal(left, 0)
})

test('a refused change is not kept on this device', async (t) => {
  const dir = tmpDir()
  const open = async () => {
    const e = createSheetEngine({ corestore: new Corestore(dir), createSwarm: () => new Hyperswarm({ bootstrap: [] }) })
    await e.init({})
    return e
  }
  let e = await open()
  t.after(async () => { try { await e.close() } catch {} cleanup() })
  const { sheetId } = await call(e, 'sheet:create', { title: 'T' })
  await call(e, 'sheet:setCell', { sheetId, row: 1, col: 1, input: 'kept' })

  // About 12 MB in one paste.
  const cell = 'y'.repeat(400000)
  const rows = Array.from({ length: 30 }, () => [cell])
  await assert.rejects(call(e, 'sheet:setCells', { sheetId, row: 2, col: 1, grid: rows }), /too big to share/)
  let g = await grid(e, sheetId)
  assert.equal(g['1,1'], 'kept')
  assert.equal(g['2,1'], undefined, 'the refused paste is gone')

  // Still editable, and the paste does not come back after a restart.
  await call(e, 'sheet:setCell', { sheetId, row: 3, col: 1, input: 'later' })
  await e.close()
  e = await open()
  g = await grid(e, sheetId)
  assert.equal(g['1,1'], 'kept')
  assert.equal(g['3,1'], 'later')
  assert.equal(g['2,1'], undefined)
})
