// Titles and names from other devices reach the screen as short plain text,
// and a part that still cannot be drawn does not take the rest with it
// (src/shared/text.js, src/ui/ErrorBoundary.jsx).

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const b4a = require('b4a')
const Y = require('yjs')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { signValue } = require('@peerloom/core/records')
const { createSheetEngine } = require('../src/worklet/engine')
const m = require('../src/worklet/membership')
const model = require('../src/sheet/sheetModel')
const { yOps } = require('../src/worklet/yOps')
const { threadsIn } = require('../src/shared/comments')
const { tmpDir, cleanup, call, waitFor } = require('./helpers')

const ODD = [{ boom: 1 }, ['x'], 7, true, null]
const LONG = 'a'.repeat(5000)

test('titles, tab names, range names and comments are always short text', () => {
  const doc = model.createDoc()
  model.initSheet(doc, { title: 'Budget' })
  const [tab] = model.tabIds(doc)
  assert.equal(model.title(doc), 'Budget')
  assert.equal(model.tabName(doc, tab), 'Sheet1')
  for (const v of ODD) {
    doc.getMap('meta').set('title', v)
    doc.getMap('tab:' + tab).set('name', v)
    doc.getMap('names').set('ODD', { name: v, tab, range: '' })
    assert.equal(model.title(doc), '')
    assert.equal(model.tabName(doc, tab), '')
    assert.deepEqual(model.getNames(doc), [])
    model.setCell(doc, tab, 1, 1, '=B1+1') // formulas read the tab names
  }
  doc.getMap('meta').set('title', LONG)
  assert.equal(model.title(doc).length, 200)

  const map = doc.getMap('comments:' + tab)
  map.set('a', { parent: null, author: 'x', text: { boom: 1 }, at: 1 })
  map.set('b', { parent: 'a', author: null, from: { boom: 1 }, text: LONG, at: 2 })
  const [thread] = threadsIn(map)
  assert.equal(thread.text, '')
  assert.equal(thread.replies[0].from, '')
  assert.equal(thread.replies[0].text.length, 2000)
})

test('the file list and Share show such a file and person as text', async (t) => {
  const testnet = await createTestnet(3)
  const e = createSheetEngine({ corestore: new Corestore(tmpDir()), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap }) })
  const guest = createSheetEngine({ corestore: new Corestore(tmpDir()), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap }) })
  t.after(async () => {
    for (const x of [e, guest]) { try { await x.close() } catch {} }
    await testnet.destroy()
    cleanup()
  })
  await e.init({})
  await guest.init({})
  const { sheetId } = await call(e, 'sheet:create', { title: 'Plan' })
  const { link } = await call(e, 'file:invite', { sheetId, role: 'viewer' })
  const { inviteId, seed } = m.parseInviteLink(link)
  const { claim, device } = m.claimFor({ sheetId, inviteId, seed, identity: guest.identity, writerKey: 'e1'.repeat(32), name: '' })
  const { sig, ...rest } = claim
  await e.append(sheetId, { type: 'inviteUse', claim: signValue({ ...rest, name: { boom: 1 } }, m.inviteKeyPair(seed).secretKey), device })
  await waitFor('the person is in', async () => (await call(e, 'file:members', { sheetId })).members.length === 2)
  const names = (await call(e, 'file:members', { sheetId })).members.map((x) => typeof x.name)
  assert.deepEqual(names, ['string', 'string'])

  const other = new Y.Doc()
  Y.applyUpdate(other, b4a.from((await call(e, 'doc:state', { sheetId })).state, 'base64'))
  const before = Y.encodeStateVector(other)
  other.getMap('meta').set('title', { boom: 1 })
  for (const op of yOps(Y.encodeStateAsUpdate(other, before))) await e.append(sheetId, op)
  await waitFor('the title changed', async () => (await call(e, 'sheet:view', { sheetId })).title !== 'Plan')
  const [f] = await call(e, 'file:list')
  assert.equal(typeof f.title, 'string')
  assert.ok(f.members.every((x) => typeof x.name === 'string'))
})

test('a part that cannot be drawn leaves the rest, and tries again', async () => {
  const { build } = await import('esbuild')
  const root = path.join(__dirname, '..')
  const out = path.join(tmpDir(), 'boundary.cjs')
  await build({
    stdin: { contents: "export * from './src/ui/ErrorBoundary.jsx'; export { createRoot } from 'react-dom/client'; export { flushSync } from 'react-dom'; export { createElement as h } from 'react'", resolveDir: root, loader: 'js' },
    outfile: out, bundle: true, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'error'
  })
  const { Window } = require('happy-dom')
  globalThis.window = new Window()
  globalThis.document = window.document
  const { ErrorBoundary, guarded, createRoot, flushSync, h } = require(out)
  const quiet = console.error
  console.error = () => {}
  try {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host, { onCaughtError () {}, onUncaughtError () {} })
    let closed = 0
    const Name = ({ value }) => h('b', null, value)
    const Panel = guarded(({ value }) => h('section', { className: 'panel' }, h('b', null, value)))
    const draw = (value) => flushSync(() => root.render(h('div', null,
      h('p', { id: 'rest' }, 'still here'),
      h(ErrorBoundary, { retry: value }, h(Name, { value })),
      h(Panel, { value, onClose: () => { closed++ } }))))
    draw('fine')
    assert.equal(host.querySelectorAll('.not-shown').length, 0)
    draw({ boom: 1 })
    assert.equal(host.querySelector('#rest').textContent, 'still here')
    assert.equal(host.querySelectorAll('.not-shown').length, 1)
    // A panel's message is a pop-up over the page.
    const button = (text) => [...document.querySelectorAll('.popup button')].find((x) => x.textContent === text)
    flushSync(() => button('Close').click())
    assert.equal(closed, 1)
    draw('mended')
    assert.equal(host.querySelector('.empty.not-shown'), null)
    flushSync(() => button('Try again').click())
    assert.equal(document.querySelector('.popup'), null)
    flushSync(() => root.unmount())
  } finally {
    console.error = quiet
    fs.rmSync(out, { force: true })
  }
})
