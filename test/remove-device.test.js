// Removing a linked device (proposals/2026-12-03-remove-linked-device.md):
// clean/merge rules, keyring round trip, online removal, offline removal over
// own-devices and over the seeder keyring, re-linking after removal and
// restoring from the recovery phrase on a previously removed device.

const test = require('node:test')
const assert = require('node:assert/strict')
const b4a = require('b4a')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { createSeeder } = require('../src/seeder/seeder')
const { cleanRemovedDevices, mergeRemovedDevices, MAX_REMOVED_DEVICES } = require('../src/worklet/devices')
const { deriveKeys, empty, seal, open, merge, TOMBSTONE_MS } = require('../src/worklet/keyring')
const { tmpDir, cleanup, waitFor, call, linkDevice } = require('./helpers')

const hex = (buf) => b4a.toString(buf, 'hex')

test('removedDevices clean, merge and keyring round trip', () => {
  const k1 = '1'.repeat(64)
  const k2 = '2'.repeat(64)
  const now = 1_700_000_000_000

  // Drops invalid keys and values.
  const cleaned = cleanRemovedDevices({
    [k1]: { at: 100, removed: true },
    badkey: { at: 100, removed: true },
    [k2]: { at: -1, removed: true },
    ['3'.repeat(64)]: { at: 100, removed: 'yes' }
  })
  assert.deepEqual(cleaned, { [k1]: { at: 100, removed: true } })

  // Later `at` wins; equal `at` favors removed: true.
  const merged = mergeRemovedDevices(
    { [k1]: { at: 100, removed: true }, [k2]: { at: 200, removed: false } },
    { [k1]: { at: 100, removed: false }, [k2]: { at: 250, removed: true } },
    now
  )
  assert.deepEqual(merged[k1], { at: 100, removed: true })
  assert.deepEqual(merged[k2], { at: 250, removed: true })

  // removed: true never expires after 30 days; removed: false does.
  const old = now - TOMBSTONE_MS - 1000
  const expired = mergeRemovedDevices(
    { [k1]: { at: old, removed: true }, [k2]: { at: old, removed: false } },
    {},
    now
  )
  assert.deepEqual(expired, { [k1]: { at: old, removed: true } })

  // Capped at MAX_REMOVED_DEVICES, keeping newest.
  const many = {}
  for (let i = 0; i < MAX_REMOVED_DEVICES + 10; i++) {
    many[i.toString(16).padStart(64, '0')] = { at: 1000 + i, removed: true }
  }
  const capped = cleanRemovedDevices(many)
  assert.equal(Object.keys(capped).length, MAX_REMOVED_DEVICES)
  assert.equal(capped[(MAX_REMOVED_DEVICES + 9).toString(16).padStart(64, '0')].at, 1000 + MAX_REMOVED_DEVICES + 9)
  assert.equal(capped['0'.repeat(64)], undefined)

  // Keyring seal/open/merge keeps removedDevices and handles older keyrings without it.
  const keys = deriveKeys(b4a.alloc(32, 7))
  const k = empty()
  k.removedDevices = { [k1]: { at: now, removed: true } }
  const opened = open(seal(k, keys, 1), keys)
  assert.deepEqual(opened.removedDevices, { [k1]: { at: now, removed: true } })
  const oldKeyring = { v: 1, files: {}, seeders: {}, folders: {}, places: {}, tags: {}, tagged: {} }
  assert.deepEqual(merge(opened, oldKeyring, now).removedDevices, { [k1]: { at: now, removed: true } })
})

test('removing a linked device over the DHT', async (t) => {
  const testnet = await createTestnet(3)
  const mkSwarm = ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap })
  const engines = []
  function watchEvents (e) {
    const events = []
    const orig = e.emit
    e.emit = (ev, data) => { events.push(ev); return orig(ev, data) }
    return events
  }
  async function mk (dir = tmpDir(), opts = {}) {
    const e = createSheetEngine({ corestore: new Corestore(dir), createSwarm: mkSwarm, keyringGapMs: 250, ...opts })
    engines.push(e)
    await e.init({})
    return e
  }
  async function closeOne (e) {
    const i = engines.indexOf(e)
    if (i >= 0) engines.splice(i, 1)
    try { await e.close() } catch {}
  }
  async function linkPair (from, toDir, opts = {}) {
    let to = await mk(toDir, opts)
    const { link } = await call(from, 'link:start')
    const r = await linkDevice(from, to, { link })
    assert.equal(r.restart, true)
    await closeOne(to)
    to = await mk(toDir, opts)
    await to.localDb.ready()
    // Ensure pending link sheets open immediately without waiting for the 2 s timer.
    const pending = (await to.localDb.get('link:pending'))?.value
    if (pending && pending.sheets) {
      await waitFor('linked device opens its sheets', async () => {
        const list = await call(to, 'file:list')
        return list.length >= pending.sheets.length
      })
    }
    return to
  }
  const seeder = await createSeeder({ dataDir: tmpDir(), bootstrap: testnet.bootstrap })
  t.after(async () => {
    for (const e of [...engines]) { try { await e.close() } catch {} }
    try { await seeder.close() } catch {}
    await testnet.destroy()
    cleanup()
  })

  await t.test('online removal drops the device from the list, signs it out and rotates its identity', async () => {
    const dirA = tmpDir()
    const dirB = tmpDir()
    const A = await mk(dirA, { platform: 'linux' })
    const { sheetId } = await call(A, 'sheet:create', { title: 'Shared budget' })
    const B = await linkPair(A, dirB, { platform: 'android' })
    const keyA = hex(A.swarm.keyPair.publicKey)
    const keyB = hex(B.swarm.keyPair.publicKey)
    const idBefore = hex(A.identity.publicKey)

    await waitFor('A sees B in linked devices', async () => (await call(A, 'app:devices')).some((d) => d.deviceKey === keyB))
    await assert.rejects(() => call(A, 'app:removeDevice', { deviceKey: keyA }), /Cannot remove this device/)

    const eventsB = watchEvents(B)

    await call(A, 'app:removeDevice', { deviceKey: keyB })
    assert.equal((await call(A, 'app:devices')).some((d) => d.deviceKey === keyB), false)

    await waitFor('B signs itself out', () => eventsB.includes('app:unlinked'))
    // Persisted state on B now holds a fresh identity, no files and the notice.
    const newId = (await B.localDb.get('identity'))?.value
    assert.ok(newId && newId.publicKey && newId.publicKey !== idBefore)
    assert.equal((await call(B, 'app:unlinkedNotice')).show, true)
    assert.equal((await call(B, 'file:list')).length, 0)
    // A still has the file.
    assert.equal((await call(A, 'file:list')).some((f) => f.sheetId === sheetId), true)

    // Restarting B boots cleanly into the new identity with the notice.
    await closeOne(B)
    const B2 = await mk(dirB, { platform: 'android' })
    assert.notEqual(hex(B2.identity.publicKey), idBefore)
    assert.equal((await call(B2, 'app:unlinkedNotice')).show, true)
    await call(B2, 'app:setUnlinkedNotice', { show: false })
    assert.equal((await call(B2, 'app:unlinkedNotice')).show, false)
    await closeOne(B2)
    await closeOne(A)
  })

  await t.test('offline removal via peer signs out B without sending new files, and re-link beats stale removal from C', async () => {
    const dirA = tmpDir()
    const dirB = tmpDir()
    const dirC = tmpDir()
    const A = await mk(dirA, { platform: 'linux' })
    await call(A, 'sheet:create', { title: 'Doc 1' })
    let B = await linkPair(A, dirB, { platform: 'ios' })
    let C = await linkPair(A, dirC, { platform: 'darwin' })
    const keyB = hex(B.swarm.keyPair.publicKey)
    const idA = hex(A.identity.publicKey)

    await waitFor('A sees B and C', async () => {
      const keys = (await call(A, 'app:devices')).map((d) => d.deviceKey)
      return keys.includes(keyB) && keys.includes(hex(C.swarm.keyPair.publicKey))
    })

    // B goes offline; A removes B and lets C learn the removal.
    await closeOne(B)
    await call(A, 'app:removeDevice', { deviceKey: keyB })
    await waitFor('C also hides B', async () => !(await call(C, 'app:devices')).some((d) => d.deviceKey === keyB))
    // C goes offline holding the stale removal; A makes a new file B should never get.
    await closeOne(C)
    await call(A, 'sheet:create', { title: 'After removal' })

    // B comes back online and meets A -> B signs out immediately.
    B = await mk(dirB, { platform: 'ios' })
    const eventsB = watchEvents(B)
    await waitFor('offline B signs out on reconnect', () => eventsB.includes('app:unlinked'))
    assert.equal((await call(B, 'file:list')).length, 0)

    // Restart B into its fresh identity, then re-link B to A.
    await closeOne(B)
    const { link } = await call(A, 'link:start')
    B = await mk(dirB, { platform: 'ios' })
    await linkDevice(A, B, { link })
    await closeOne(B)
    B = await mk(dirB, { platform: 'ios' })
    assert.equal(hex(B.identity.publicKey), idA)

    const eventsB2 = watchEvents(B)
    // Now C comes back online with the older removed: true record.
    C = await mk(dirC, { platform: 'darwin' })
    await waitFor('C receives the newer re-link and shows B again', async () => {
      return !(await C.devices.isRemoved(keyB))
    })
    assert.equal(eventsB2.includes('app:unlinked'), false)

    await closeOne(C)
    await closeOne(B)
    await closeOne(A)
  })

  await t.test('offline removal via seeder keyring signs out an idle device, and phrase restore brings it back', async () => {
    const dirA = tmpDir()
    const dirB = tmpDir()
    const dirD = tmpDir()
    const A = await mk(dirA, { platform: 'linux' })
    await call(A, 'seeder:pair', { link: seeder.openPairing().link })
    await call(A, 'sheet:create', { title: 'Backed up' })
    let B = await linkPair(A, dirB, { platform: 'android' })
    const keyB = hex(B.swarm.keyPair.publicKey)
    const { phrase } = await call(A, 'link:phrase')
    await waitFor('A sees B in linked devices', async () => (await call(A, 'app:devices')).some((d) => d.deviceKey === keyB))
    await call(B, 'seeder:pair', { link: seeder.openPairing().link })
    await waitFor('B writes initial keyring', async () => (await call(B, 'app:keyring')).seeders === 1)

    // B goes offline; A removes B, pushes keyring to seeder, then A goes offline too.
    await closeOne(B)
    await call(A, 'app:removeDevice', { deviceKey: keyB })
    await A.keyring.run({ force: true })
    await closeOne(A)

    // B wakes up with ONLY the seeder online and no local changes -> pulls keyring and signs out.
    B = await mk(dirB, { platform: 'android' })
    const eventsB = watchEvents(B)
    await waitFor('B signs out via seeder keyring', async () => {
      await B.keyring.run()
      return eventsB.includes('app:unlinked')
    })
    assert.equal((await call(B, 'file:list')).length, 0)

    // Restoring from the recovery phrase on a fresh device keeps B hidden.
    let D = await mk(dirD, { platform: 'darwin', restoreLookMs: 8000 })
    assert.equal((await call(D, 'app:restorePhrase', { phrase })).restart, true)
    await closeOne(D)
    D = await mk(dirD, { platform: 'darwin', restoreLookMs: 8000 })
    await waitFor('D restores files from seeder', async () => {
      const st = await call(D, 'app:restoreStatus')
      return st && st.state === 'done'
    })
    assert.equal(await D.devices.isRemoved(keyB), true)
    assert.equal((await call(D, 'app:devices')).some((d) => d.deviceKey === keyB), false)
    assert.equal((await call(D, 'file:list')).length, 1)

    // Restoring from the recovery phrase on a device whose key is marked
    // removed in the keyring brings it back without signing it out again.
    const dirE = tmpDir()
    let E = await mk(dirE, { platform: 'android', restoreLookMs: 8000 })
    const keyE = hex(E.swarm.keyPair.publicKey)
    await call(D, 'app:removeDevice', { deviceKey: keyE })
    await D.keyring.run({ force: true })
    await closeOne(D)
    const res = await call(E, 'app:restorePhrase', { phrase })
    assert.equal(res.restart, true)
    await closeOne(E)
    E = await mk(dirE, { platform: 'android', restoreLookMs: 8000 })
    const eventsE = watchEvents(E)
    await waitFor('restore finishes on previously removed device', async () => {
      const st = await call(E, 'app:restoreStatus')
      return st && st.state === 'done'
    })
    assert.equal(eventsE.includes('app:unlinked'), false)
    assert.equal(await E.devices.isRemoved(keyE), false)
    assert.equal((await call(E, 'file:list')).length, 1)
    await closeOne(E)
    await closeOne(B)
  })
})
