// Linking a person's devices (proposals/2026-10-03-device-linking.md).

const test = require('node:test')
const assert = require('node:assert/strict')
const b4a = require('b4a')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { parseLink } = require('../src/worklet/linking')
const { tmpDir, cleanup, waitFor, call, linkDevice, grid } = require('./helpers')

const hex = (buf) => b4a.toString(buf, 'hex')

test('linking a new device and the recovery phrase', async (t) => {
  const testnet = await createTestnet(3)
  const mkSwarm = ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap })
  const open = []
  async function device (name, dir = tmpDir()) {
    const tag = name || 'new'
    const log = process.env.DEBUG_LINK ? (m) => console.log(Date.now() % 100000, tag, m) : undefined
    const e = createSheetEngine({ corestore: new Corestore(dir), createSwarm: mkSwarm, log })
    open.push(e)
    await e.init({})
    if (name) await call(e, 'app:setName', { name })
    return e
  }
  t.after(async () => {
    for (const e of open) { try { await e.close() } catch {} }
    await testnet.destroy()
    cleanup()
  })

  const A = await device('Alex')
  const C = await device('Cam')
  const { sheetId: own } = await call(A, 'sheet:create', { title: 'Mine' })
  await call(A, 'sheet:setCell', { sheetId: own, row: 1, col: 1, input: 'alex owns this' })
  const { sheetId: edits } = await call(C, 'sheet:create', { title: 'Cam edits' })
  const { sheetId: views } = await call(C, 'sheet:create', { title: 'Cam views' })
  for (const [sheetId, role] of [[edits, 'editor'], [views, 'viewer']]) {
    const { link } = await call(C, 'sheet:invite', { sheetId, role })
    await call(A, 'sheet:join', { link })
    await waitFor('A joined ' + role, async () => (await call(A, 'sheet:view', { sheetId })).myRole === role)
  }

  const dirB = tmpDir()
  let B = await device(null, dirB)

  await t.test('a new device takes on the identity and every sheet', async () => {
    const { link } = await call(A, 'link:start')
    assert.match(link, /^pearoffice:\/\/link\?/)
    const r = await linkDevice(A, B, { link })
    assert.deepEqual(r, { restart: true, sheets: 3 })
    // The shell restarts the worklet; here, a new engine on the same store.
    await B.close()
    B = await device(null, dirB)
    assert.equal(hex(B.identity.publicKey), hex(A.identity.publicKey))
    assert.equal((await call(B, 'app:me')).name, 'Alex')
    await waitFor('B has all three sheets', async () => [own, edits, views].every((s) => B.bases.get(s)), { timeout: 20000 })
    await waitFor('B can write where Alex can', async () =>
      B.bases.get(own).writable && B.bases.get(edits).writable && (await call(B, 'sheet:view', { sheetId: views })).myRole === 'viewer', { timeout: 30000 })
    assert.equal(B.bases.get(views).writable, false)
    assert.equal((await grid(B, own))['1,1'], 'alex owns this')
  })

  await t.test('the linked device has the same rights: owner, editor, viewer', async () => {
    // Just after admission a file can briefly say "Still getting edit access"
    // again while it settles (seen once under load); the app asks to try
    // again in a moment, so does this.
    const settled = async (fn) => {
      for (let i = 0; ; i++) {
        try { return await fn() } catch (e) {
          if (i >= 50 || !/Still getting edit access/.test(e.message)) throw e
          await new Promise((resolve) => setTimeout(resolve, 200))
        }
      }
    }
    const { link } = await settled(() => call(B, 'sheet:invite', { sheetId: own, role: 'viewer' }))
    assert.match(link, /^pearoffice:\/\/join\?/)
    await settled(() => call(B, 'sheet:setCell', { sheetId: edits, row: 2, col: 1, input: 'from the second device' }))
    await waitFor('Cam sees it', async () => (await grid(C, edits))['2,1'] === 'from the second device')
    await assert.rejects(call(B, 'sheet:setCell', { sheetId: views, row: 1, col: 1, input: 'x' }), /not edit/)
    // Still one member per person: Alex appears once in Cam's sheet.
    const { members } = await call(C, 'sheet:members', { sheetId: edits })
    assert.deepEqual(members.map((m) => m.name).sort(), ['Alex', 'Cam'])
  })

  await t.test('a used link, a tampered link and a device with sheets are refused', async () => {
    const { link } = await call(A, 'link:start')
    const tampered = link.replace(/k=[^&]+/, 'k=' + 'A'.repeat(43))
    const D = await device(null)
    await assert.rejects(call(D, 'link:join', { link: tampered }), /does not check out/)
    const E = await device(null)
    await linkDevice(A, E, { link })
    await assert.rejects(call(D, 'link:join', { link }), /already been used|closed/)
    const { link: fresh } = await call(A, 'link:start')
    await assert.rejects(call(C, 'link:join', { link: fresh }), /already has files/)
  })

  await t.test('the device with the files asks first, and both show the same number', async () => {
    const D = await device(null)
    const E = await device(null)
    const before = hex(D.identity.publicKey)
    const asked = async () => {
      await waitFor('A asks', async () => (await call(A, 'link:status')).ask)
      const { ask } = await call(A, 'link:status')
      await waitFor('the same number on the new device', async () => (await call(D, 'link:status')).number === ask.number)
      assert.match(ask.number, /^\d{6}$/)
      assert.match(ask.name, /computer|Mac/i)
      return ask
    }
    const join = (link) => call(D, 'link:join', { link }).then(() => 'joined', (err) => err.message)

    // Cancel on the new device: the question goes, the link still works.
    const { link } = await call(A, 'link:start')
    let joining = join(link)
    const first = await asked()
    await call(D, 'link:cancel')
    assert.equal(await joining, 'Linking was cancelled')
    await waitFor('the question is gone', async () => (await call(A, 'link:status')).ask === null)
    assert.equal((await call(D, 'link:status')).number, null)
    assert.deepEqual(await call(A, 'link:answer', { id: first.id, yes: true }), { ok: false })

    // While it asks for one device, another is refused.
    joining = join(link)
    const second = await asked()
    assert.notEqual(second.id, first.id)
    await assert.rejects(call(E, 'link:join', { link }), /already been used/)
    assert.equal((await call(A, 'link:status')).ask.id, second.id)

    // No on the device with the files: nothing is shared, the link is closed.
    assert.deepEqual(await call(A, 'link:answer', { id: second.id, yes: false }), { ok: true })
    assert.equal(await joining, 'Your other device did not link. Nothing was shared.')
    assert.equal(hex(D.identity.publicKey), before)
    assert.equal((await D.localDb.get('phrase:root')).value.root === (await A.localDb.get('phrase:root')).value.root, false)
    assert.equal((await call(D, 'link:status')).joined, false)
    joining = join(link)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    assert.equal((await call(A, 'link:status')).ask, null)
    await call(D, 'link:cancel')
    assert.match(await joining, /cancelled|closed/)

    // Yes on a new link.
    const { link: fresh } = await call(A, 'link:start')
    joining = join(fresh)
    const third = await asked()
    assert.deepEqual(await call(A, 'link:answer', { id: third.id, yes: true }), { ok: true })
    assert.equal(await joining, 'joined')
    assert.deepEqual(await call(D, 'link:status'), { ask: null, number: null, joined: true })
    assert.equal((await D.localDb.get('phrase:root')).value.root, (await A.localDb.get('phrase:root')).value.root)
  })

  await t.test('links from other versions are refused', async () => {
    const { link } = await call(A, 'link:start')
    assert.match(link, /&v=2$/)
    assert.throws(() => parseLink(link.replace('&v=2', '&v=1')), /Update PearOffice on your other device/)
    assert.throws(() => parseLink(link.replace('&v=2', '&v=3')), /needs a newer version/)
  })

  await t.test('a join still looking for the other device can be cancelled', async () => {
    const G = await device(null)
    const { link } = await call(A, 'link:start')
    // A link to a device that is not there: the join waits until cancelled.
    const nowhere = link.replace(/a=[0-9a-f]{64}/, 'a=' + 'ab'.repeat(32))
    const started = Date.now()
    const joining = call(G, 'link:join', { link: nowhere }).then(() => 'joined', (err) => err.message)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal((await call(G, 'link:cancel')).ok, true)
    assert.equal(await joining, 'Linking was cancelled')
    assert.ok(Date.now() - started < 10000, 'stopped well before the 2 minute limit')
    assert.equal((await call(G, 'link:cancel')).ok, true, 'cancelling with nothing waiting is fine')
    const joining2 = call(G, 'link:join', { link: nowhere }).then(() => 'joined', (err) => err.message)
    await new Promise((resolve) => setTimeout(resolve, 100))
    await G.close()
    assert.equal(await joining2, 'Linking was cancelled')
  })

  await t.test('the recovery phrase restores the identity on a fresh install', async () => {
    const { phrase } = await call(A, 'link:phrase')
    assert.equal(phrase.split(' ').length, 12)
    const dirF = tmpDir()
    let F = await device(null, dirF)
    assert.deepEqual(await call(F, 'app:restorePhrase', { phrase }), { restart: true })
    await F.close()
    F = await device(null, dirF)
    assert.equal(hex(F.identity.publicKey), hex(A.identity.publicKey))
    await assert.rejects(call(C, 'app:restorePhrase', { phrase }), /already has files/)
  })
})

test('a linked device whose files come late still gets edit access', async (t) => {
  const testnet = await createTestnet(3)
  const mkSwarm = ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap })
  const open = []
  async function device (dir) {
    const e = createSheetEngine({ corestore: new Corestore(dir), createSwarm: mkSwarm })
    open.push(e)
    await e.init({})
    return e
  }
  t.after(async () => {
    for (const e of open) { try { await e.close() } catch {} }
    await testnet.destroy()
    cleanup()
  })

  const dirA = tmpDir()
  const dirB = tmpDir()
  let A = await device(dirA)
  const { sheetId } = await call(A, 'sheet:create', { title: 'Mine' })
  let B = await device(dirB)
  const { link } = await call(A, 'link:start')
  await linkDevice(A, B, { link })
  await A.close()
  await B.close()
  B = await device(dirB)
  // Past the last look at which files still need edit access (engine.js, 10 s).
  await new Promise((resolve) => setTimeout(resolve, 12000))
  assert.equal(B.bases.get(sheetId).writable, false)
  A = await device(dirA)
  await waitFor('B can write', async () => B.bases.get(sheetId).writable, { timeout: 40000 })
})
