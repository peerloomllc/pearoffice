// Letting someone in to a file (src/worklet/join.js): they are in the list of
// people before they get the key, and a link that ended gives nothing. Real
// engines on a local DHT testnet, and a joiner of its own
// (support/rawJoiner.js). `old` is a request as PearOffice 1.1.19 sends it.

const test = require('node:test')
const assert = require('node:assert/strict')
const b4a = require('b4a')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { createSeeder } = require('../src/seeder/seeder')
const m = require('../src/worklet/membership')
const { tmpDir, cleanup, waitFor, call, linkDevice, grid } = require('./helpers')
const { rawJoiner, keyPair } = require('./support/rawJoiner')

const hex = (buf) => b4a.toString(buf, 'hex')
const ENDED = /does not work any more/
const USED = /already been used/

async function setup (t) {
  const testnet = await createTestnet(3)
  const { bootstrap } = testnet
  const engines = []
  t.after(async () => {
    for (const e of engines) { try { await e.close() } catch {} }
    await testnet.destroy()
    cleanup()
  })
  // A device; `dir` starts one again after it was closed.
  return {
    bootstrap,
    engines,
    async device (name, dir = tmpDir()) {
      const e = createSheetEngine({ corestore: new Corestore(dir), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap }) })
      e.dir = dir
      engines.push(e)
      await e.init({})
      if (name) await call(e, 'app:setName', { name })
      return e
    }
  }
}

const invite = async (e, sheetId, role = 'viewer') => (await call(e, 'file:invite', { sheetId, role })).link
const people = async (e, sheetId) => (await call(e, 'file:members', { sheetId })).members
const listed = async (e, sheetId) => (await people(e, sheetId)).filter((x) => !x.isMe).map((x) => x.identity).sort()
const open = async (e, sheetId) => (await call(e, 'file:members', { sheetId })).invites.length
const isIn = (e, sheetId, role) => waitFor('in as ' + role, async () => (await people(e, sheetId)).some((x) => x.isMe && x.role === role), { timeout: 40000 })
const knows = (e, sheetId, key) => waitFor('has ' + key.slice(0, 12), async () => !!(await e.bases.get(sheetId).view.get(key)), { timeout: 40000 })
const inviteId = (link) => m.parseInviteLink(link).inviteId

for (const kind of ['sheet', 'doc', 'slides']) {
  test('a ' + kind + ': whoever gets the key is listed before they have it', { timeout: 60000 }, async (t) => {
    const { device, bootstrap } = await setup(t)
    let owner = await device('Olive')
    for (const role of ['viewer', 'editor']) {
      for (const old of [false, true]) {
        const what = role + (old ? ', old' : '')
        const { sheetId } = await call(owner, kind + ':create', { title: 'Trip' })
        const link = await invite(owner, sheetId, role)
        const x = rawJoiner(t, link, bootstrap)
        const answer = await x.ask(x.request({ old }))
        assert.equal(answer.t, 'welcome', what)
        assert.equal(answer.kind, kind)
        assert.deepEqual((await people(owner, sheetId)).map((p) => [p.name, p.role]), [['Olive', 'owner'], ['Raw', role]], what)
        assert.equal(await open(owner, sheetId), 0, what)
        // The same person may ask again, for when the answer got lost. Also
        // after the owner's device started again.
        assert.equal((await x.ask(x.request({ old }))).t, 'welcome', what)
        if (role === 'editor') {
          await owner.close()
          owner = await device(null, owner.dir)
          await waitFor('welcome after a restart', async () => (await x.ask(x.request({ old }))).t === 'welcome')
        }
        assert.deepEqual(await listed(owner, sheetId), [x.identity], what)
        // An app up to 1.1.19 sends its claim now, and its device is added.
        const { claim, device: proof } = x.request()
        if (old) x.send({ t: 'claim', claim, device: proof })
        await knows(owner, sheetId, 'device/' + proof.writerKey)
        // Another device of someone in the list.
        const second = x.request({ writerKey: hex(keyPair().publicKey) })
        if (!old) assert.equal((await x.ask(second)).t, 'welcome', what)
        if (!old) await knows(owner, sheetId, 'device/' + second.device.writerKey)
        // Taken out, they get nothing any more.
        const { sheetId: next } = await call(owner, 'file:removeMember', { sheetId, identity: x.identity })
        assert.deepEqual(await listed(owner, next), [], what)
        const { sealed } = (await owner.bases.get(sheetId).view.get('moved')).value
        assert.deepEqual(Object.keys(sealed), [hex(owner.identity.publicKey)], what)
        assert.match((await x.ask(x.request({ old }))).reason, ENDED, what)
      }
    }
  })
}

test('only a person\'s own request over their own connection counts', { timeout: 90000 }, async (t) => {
  const { device, bootstrap } = await setup(t)
  const owner = await device('Olive')
  const { sheetId } = await call(owner, 'sheet:create', { title: 'Trip' })
  const link = await invite(owner, sheetId)
  const [x, y] = [rawJoiner(t, link, bootstrap), rawJoiner(t, link, bootstrap)]
  const good = x.request()
  const other = keyPair()
  const wrong = {
    'sent on by someone else': [y, good],
    'signed for another connection': [x, x.request({ node: hex(other.publicKey) })],
    'no connection named': [x, { ...good, here: undefined }],
    'the claim changed': [x, { ...good, claim: { ...good.claim, writerKey: hex(other.publicKey) } }],
    'the claim of one and the device of another': [x, { ...good, device: x.request({ identity: other }).device }],
    'a proof for another device': [x, { ...good, device: x.request({ writerKey: hex(other.publicKey) }).device }],
    'the connection of one and the claim of another': [x, { ...good, here: x.request({ identity: other }).here }],
    'an empty claim': [x, { ...good, claim: {} }],
    'the owner\'s name, from an older version': [x, x.request({ old: true, identity: { publicKey: owner.identity.publicKey } })],
    'a name that is no key, from an older version': [x, x.request({ old: true, identity: { publicKey: b4a.alloc(32, 255) } })]
  }
  for (const [what, [from, msg]] of Object.entries(wrong)) {
    const answer = await from.ask(msg, 1500)
    assert.equal(answer && answer.t, 'reject', what)
    assert.deepEqual(await listed(owner, sheetId), [], what)
  }
  // The link itself is still good.
  assert.equal((await x.ask(good)).t, 'welcome')
  assert.deepEqual(await listed(owner, sheetId), [x.identity])
})

test('used, cancelled and expired links, and links of a file that moved or was deleted, give nothing', { timeout: 120000 }, async (t) => {
  const { device, bootstrap } = await setup(t)
  const owner = await device('Olive')
  const editor = await device('Ed')
  const { sheetId } = await call(owner, 'sheet:create', { title: 'Trip' })
  const refused = async (link, why, id = sheetId, who = [hex(editor.identity.publicKey)]) => {
    for (const old of [false, true]) {
      const x = rawJoiner(t, link, bootstrap)
      await waitFor(String(why), async () => { await x.ask(x.request({ old }), 1500); assert.equal(x.got.some((r) => r.t === 'welcome'), false); return x.got.some((r) => why.test(r.reason)) }, { timeout: 15000 })
    }
    assert.deepEqual(await listed(owner, id), who)
  }
  const used = await invite(owner, sheetId, 'editor')
  await call(editor, 'file:join', { link: used })
  await isIn(editor, sheetId, 'editor')
  await refused(used, USED)

  const cancelled = await invite(owner, sheetId)
  assert.equal(await open(owner, sheetId), 1)
  await call(owner, 'file:cancelInvite', { sheetId, inviteId: inviteId(cancelled) })
  await refused(cancelled, USED)

  const late = m.inviteOp({ sheetId, owner: owner.identity, role: 'viewer', expiresAt: Date.now() - 1000 })
  await owner.append(sheetId, late.op)
  const { groupKey } = (await owner.localDb.get('groups:joined:' + sheetId)).value
  await refused(m.inviteLink({ sheetId, groupKey, inviteId: late.inviteId, seed: late.seed, owner: hex(owner.identity.publicKey), role: 'viewer' }), /has expired/)

  const before = await invite(owner, sheetId)
  const { sheetId: next } = await call(owner, 'file:removeMember', { sheetId, identity: hex(editor.identity.publicKey) })
  await refused(before, ENDED, next, [])

  // The owner's device drops a deleted file right away, so there may be no
  // answer at all.
  const last = await invite(owner, next)
  const xs = [false, true].map((old) => ({ old, x: rawJoiner(t, last, bootstrap) }))
  for (const { x } of xs) await waitFor('connected', () => x.channels.size > 0)
  await call(owner, 'file:deleteForEveryone', { sheetId: next })
  for (const { x, old } of xs) assert.notEqual((await x.ask(x.request({ old }), 1500))?.t, 'welcome')
})

test('two people with one link at once: one gets in', { timeout: 60000 }, async (t) => {
  const { device, bootstrap } = await setup(t)
  const owner = await device('Olive')
  const { sheetId } = await call(owner, 'doc:create', { title: 'Trip' })
  const link = await invite(owner, sheetId)
  const xs = [false, false, true, true].map((old) => ({ old, x: rawJoiner(t, link, bootstrap) }))
  for (const { x } of xs) await waitFor('connected', () => x.channels.size > 0)
  const answers = await Promise.all(xs.map(({ x, old }) => x.ask(x.request({ old }), 10000)))
  assert.deepEqual(answers.map((r) => r.t).sort(), ['reject', 'reject', 'reject', 'welcome'])
  assert.deepEqual(await listed(owner, sheetId), [xs[answers.findIndex((r) => r.t === 'welcome')].x.identity])
})

test('two of the owner\'s devices let someone in with one link while apart: both are listed', { timeout: 120000 }, async (t) => {
  const { device, bootstrap } = await setup(t)
  let a = await device('Olive')
  const { sheetId } = await call(a, 'sheet:create', { title: 'Trip' })
  const [link, cancelled] = [await invite(a, sheetId, 'editor'), await invite(a, sheetId)]
  let b = await device()
  await linkDevice(a, b, { link: (await call(a, 'link:start')).link })
  await b.close()
  b = await device(null, b.dir)
  await waitFor('the second device has the file', () => b.bases.get(sheetId) && b.bases.get(sheetId).writable, { timeout: 40000 })
  for (const l of [link, cancelled]) await knows(b, sheetId, 'invite/' + inviteId(l))
  const [x, y, z] = [link, link, cancelled].map((l) => rawJoiner(t, l, bootstrap))
  const welcome = (j) => waitFor('let in', async () => (await j.ask(j.request())).t === 'welcome')

  await a.close()
  await welcome(x)
  await welcome(z)
  await b.close()
  a = await device(null, a.dir)
  await call(a, 'file:cancelInvite', { sheetId, inviteId: inviteId(cancelled) })
  await welcome(y)
  assert.deepEqual(await listed(a, sheetId), [y.identity])
  b = await device(null, b.dir)
  const all = [x, y, z].map((j) => j.identity).sort().join()
  for (const e of [a, b]) await waitFor('all listed', async () => (await listed(e, sheetId)).join() === all, { timeout: 60000 })
  for (const j of [x, y]) await knows(a, sheetId, 'device/' + hex(j.writer.publicKey))
})

test('only the owner\'s devices let people in; a newcomer waits for them, also over a restart', { timeout: 120000 }, async (t) => {
  const { device, bootstrap } = await setup(t)
  let owner = await device('Olive')
  const editor = await device('Ed')
  let late = await device('Late')
  const { sheetId } = await call(owner, 'sheet:create', { title: 'Trip' })
  await call(owner, 'sheet:setCell', { sheetId, row: 1, col: 1, input: 'hello' })
  await call(editor, 'file:join', { link: await invite(owner, sheetId, 'editor') })
  await isIn(editor, sheetId, 'editor')
  const link = await invite(owner, sheetId, 'editor')
  await knows(editor, sheetId, 'invite/' + inviteId(link))
  // What versions up to 1.1.19 go by.
  assert.ok((await editor.bases.get(sheetId).view.get('invite/' + inviteId(link))).value.expiresAt < Date.now())
  await owner.close()

  const x = rawJoiner(t, link, bootstrap)
  assert.equal(await x.ask(x.request(), 2000), null)
  assert.match((await x.ask(x.request({ old: true }))).reason, /needs PearOffice open/)
  assert.equal((await listed(editor, sheetId)).length, 1)

  await call(late, 'file:join', { link })
  await late.close()
  late = await device(null, late.dir)
  owner = await device(null, owner.dir)
  await isIn(late, sheetId, 'editor')
  assert.equal((await listed(owner, sheetId)).length, 2)
  // Its own writer key was in the claim, so it can write right away.
  await waitFor('late can write', () => late.bases.get(sheetId).writable)
  await waitFor('late has the content', async () => (await grid(late, sheetId))['1,1'] === 'hello')
})

test('a join goes on when the app stopped between the key and opening the file', { timeout: 60000 }, async (t) => {
  const { device } = await setup(t)
  const owner = await device('Olive')
  let viewer = await device('Vi')
  const { sheetId } = await call(owner, 'doc:create', { title: 'Trip' })
  const link = await invite(owner, sheetId)
  await viewer.localDb.put('joins:pending:' + sheetId, { link, name: 'Vi', welcomed: true, startedAt: Date.now() })
  await viewer.close()
  viewer = await device(null, viewer.dir)
  await isIn(viewer, sheetId, 'viewer')
  assert.equal((await listed(owner, sheetId)).length, 1)
})

test('with a seeder and a folder: a newcomer keeps up while the owner is away, and the file stays in its folder', { timeout: 120000 }, async (t) => {
  const { device, bootstrap, engines } = await setup(t)
  const seeder = await createSeeder({ dataDir: tmpDir(), bootstrap })
  engines.push(seeder)
  let owner = await device('Olive')
  await call(owner, 'seeder:pair', { link: seeder.openPairing().link })
  const { sheetId } = await call(owner, 'sheet:create', { title: 'Trip' })
  await call(owner, 'seeder:addToSheet', { sheetId, seederKey: hex(seeder.seederKey) })
  const place = async (e, name) => { const { id } = await call(e, 'file:newFolder', { name }); await call(e, 'file:place', { sheetId, folder: id }); return id }
  const ownerFolder = await place(owner, 'Mine')
  let editor = await device('Ed')
  await call(editor, 'file:join', { link: await invite(owner, sheetId, 'editor') })
  await isIn(editor, sheetId, 'editor')
  const folder = await place(editor, 'Shared')
  assert.equal((await call(owner, 'file:folders')).places[sheetId], ownerFolder)

  await editor.close()
  await call(owner, 'sheet:setCell', { sheetId, row: 1, col: 1, input: 'while away' })
  const done = async () => {
    for (const w of owner.bases.get(sheetId).activeWriters) {
      const held = seeder.peer.store.get({ key: w.core.key })
      await held.ready()
      const ok = held.contiguousLength >= w.core.length
      await held.close()
      if (!ok) return false
    }
    return true
  }
  await waitFor('the seeder has it', done, { timeout: 40000 })
  await owner.close()
  editor = await device(null, editor.dir)
  await waitFor('from the seeder alone', async () => (await grid(editor, sheetId))['1,1'] === 'while away', { timeout: 40000 })
  assert.equal((await call(editor, 'file:folders')).places[sheetId], folder)
  await call(editor, 'sheet:setCell', { sheetId, row: 2, col: 1, input: 'back' })
  owner = await device(null, owner.dir)
  await waitFor('the owner has the edit', async () => (await grid(owner, sheetId))['2,1'] === 'back', { timeout: 40000 })
})
