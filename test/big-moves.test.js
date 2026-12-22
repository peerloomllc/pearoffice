// A file bigger than one change (about 11 MB, src/worklet/yOps.js) can be
// tidied up, lose a person and be made from a template: its content goes as
// several changes (src/worklet/splitUpdate.js).

const test = require('node:test')
const assert = require('node:assert/strict')
const Y = require('yjs')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { splitUpdate } = require('../src/worklet/splitUpdate')
const { fileOps, SEND_CHARS } = require('../src/worklet/yOps')
const { tmpDir, cleanup, waitFor, call } = require('./helpers')

// Every kind of thing a file holds, written by several people who saw each
// other's changes, with some of it deleted.
function busyDoc (people = 4, rounds = 60) {
  let seed = 7
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  const docs = Array.from({ length: people }, (_, i) => { const d = new Y.Doc(); d.clientID = 1000 + i * 77; return d })
  const share = () => { for (const a of docs) for (const b of docs) if (a !== b) Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b))) }
  for (let r = 0; r < rounds; r++) {
    for (const d of docs) {
      d.transact(() => {
        const map = d.getMap('m')
        map.set('k' + rnd(20), { v: rnd(1000), s: 'x'.repeat(rnd(200)) })
        const nested = new Y.Map()
        map.set('n' + rnd(5), nested)
        nested.set('inside', [1, 'two', null])
        const list = d.getArray('a')
        list.insert(rnd(list.length + 1), ['item' + rnd(99), rnd(9)])
        if (list.length > 10 && rnd(2)) list.delete(rnd(list.length - 3), 2)
        const body = d.getXmlFragment('body')
        const p = new Y.XmlElement('paragraph')
        const text = new Y.XmlText()
        p.insert(0, [text])
        body.insert(rnd(body.length + 1), [p])
        text.insert(0, 'h\u00e9llo \u{1f350} '.repeat(1 + rnd(20)), { bold: true })
        if (body.length > 8 && rnd(2)) body.delete(rnd(body.length - 2), 1)
      })
    }
    if (rnd(3)) share()
  }
  share()
  return docs[0]
}
const same = (a, b) => Buffer.compare(Buffer.from(Y.encodeStateAsUpdate(a)), Buffer.from(Y.encodeStateAsUpdate(b))) === 0

test('the pieces of an update leave the same document, each needing only those before', () => {
  const from = busyDoc()
  const state = Y.encodeStateAsUpdate(from)
  for (const max of [200, 5000, 40000]) {
    const pieces = splitUpdate(state, max)
    assert.equal(pieces.length > 1, true)
    const into = new Y.Doc()
    let waited = false
    for (const p of pieces) { Y.applyUpdate(into, p); if (into.store.pendingStructs) waited = true }
    assert.equal(waited, false, 'nothing had to wait')
    into.getMap('m'); into.getArray('a'); into.getXmlFragment('body')
    assert.deepEqual(into.toJSON(), from.toJSON())
    assert.equal(Y.equalSnapshots(Y.snapshot(into), Y.snapshot(from)), true)
    assert.equal(same(into, from), true)
    // In any order too, as Autobase may give them.
    const back = new Y.Doc()
    for (const p of [...pieces].reverse()) Y.applyUpdate(back, p)
    assert.equal(Y.equalSnapshots(Y.snapshot(back), Y.snapshot(from)), true)
  }
  // Only what someone lacks (edits made offline), split the same way.
  const older = busyDoc(4, 30)
  const part = Y.encodeStateAsUpdate(from, Y.encodeStateVector(older))
  for (const p of splitUpdate(part, 3000)) Y.applyUpdate(older, p)
  assert.equal(Y.equalSnapshots(Y.snapshot(older), Y.snapshot(from)), true)
  assert.equal(splitUpdate(state).length, 1)
})

test('a file over the limit is tidied up, loses a person and becomes a template copy', { timeout: 280000 }, async (t) => {
  const testnet = await createTestnet(3)
  const engines = []
  async function device (name) {
    const e = createSheetEngine({ corestore: new Corestore(tmpDir()), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap }) })
    engines.push(e)
    await e.init({})
    await call(e, 'app:setName', { name })
    return e
  }
  t.after(async () => {
    for (const e of engines) { try { await e.close() } catch {} }
    await testnet.destroy()
    cleanup()
  })
  const owner = await device('Owner')
  const editor = await device('Editor')
  const guest = await device('Guest')
  const { sheetId } = await call(owner, 'sheet:create', { title: 'Huge' })
  for (const e of [editor, guest]) {
    const { link } = await call(owner, 'sheet:invite', { sheetId, role: 'editor' })
    await call(e, 'sheet:join', { link })
    await waitFor('in', async () => e.bases.get(sheetId)?.writable)
  }
  // Three pastes of 5 MB: each fits in a change, the file does not.
  const cell = (r) => String.fromCharCode(97 + r % 26).repeat(500000)
  for (let p = 0; p < 3; p++) await call(owner, 'sheet:setCells', { sheetId, row: 1 + p * 10, col: 1, grid: Array.from({ length: 10 }, (_, i) => [cell(p * 10 + i)]) })
  const textAt = async (e, id, row) => { const c = (await call(e, 'sheet:view', { sheetId: id })).cells.find((x) => x.row === row && x.col === 1); return c ? c.input.length + c.input[0] : null }
  const whole = async (e, id) => { const v = await call(e, 'sheet:view', { sheetId: id }); return v.cells.filter((c) => c.col === 1 && c.input === cell(c.row - 1)).length }
  await waitFor('editor has it', async () => (await whole(editor, sheetId)) === 30, { timeout: 90000 })
  const doc = (await owner.sheets.load(sheetId)).guarded.doc
  assert.equal(Y.encodeStateAsUpdate(doc).byteLength > SEND_CHARS * 3 / 4, true)
  assert.equal(fileOps(Y.encodeStateAsUpdate(doc)).filter((op) => !op.part || op.part.i === 0).length > 1, true)

  const tidied = (await call(owner, 'sheet:compact', { sheetId })).sheetId
  // Two copies of a big file may not fit in a phone's memory.
  assert.equal(owner.sheets.peek(sheetId), null, 'the old copy is let go')
  assert.equal(await whole(owner, tidied), 30)
  await waitFor('editor follows', async () => !!editor.bases.get(tidied)?.writable && (await whole(editor, tidied)) === 30, { timeout: 90000 })
  await call(editor, 'sheet:setCell', { sheetId: tidied, row: 40, col: 1, input: 'still works' })
  await waitFor('owner sees it', async () => (await textAt(owner, tidied, 40)) === '11s')
  // One start in version history, holding everything.
  const list = (await call(owner, 'file:versions', { sheetId: tidied })).versions
  assert.equal(list.filter((v) => v.start).length, 1)

  const members = (await call(owner, 'file:members', { sheetId: tidied })).members
  const out = members.find((m) => m.name === 'Guest')
  const moved = (await call(owner, 'file:removeMember', { sheetId: tidied, identity: out.identity })).sheetId
  assert.equal(await whole(owner, moved), 30)
  await waitFor('editor follows again', async () => !!editor.bases.get(moved)?.writable && (await whole(editor, moved)) === 30, { timeout: 90000 })
  await waitFor('guest is told', async () => (await guest.localDb.get('moves:' + tidied))?.value?.removed === true, { timeout: 90000 })

  await call(owner, 'file:setTemplate', { sheetId: moved, template: true })
  const copy = (await call(owner, 'file:fromTemplate', { sheetId: moved })).sheetId
  assert.equal(await whole(owner, copy), 30)
})
