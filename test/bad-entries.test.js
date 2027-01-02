// Only entries with a real writer key count (src/worklet/membership.js,
// join.js).

const test = require('node:test')
const assert = require('node:assert/strict')
const b4a = require('b4a')
const sodium = require('sodium-universal')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const m = require('../src/worklet/membership')
const { tmpDir, cleanup, call, grid } = require('./helpers')

const hex = (buf) => b4a.toString(buf, 'hex')
const GOOD = 'e1'.repeat(32)
const BAD = ['', 'zz', 'ab'.repeat(31), 'zz'.repeat(32), GOOD + 'ab', GOOD.toUpperCase(), [GOOD], 7, null]

function keyPair () {
  const publicKey = b4a.alloc(32)
  const secretKey = b4a.alloc(64)
  sodium.crypto_sign_keypair(publicKey, secretKey)
  return { publicKey, secretKey }
}

test('entries with a bad writer key are skipped', async (t) => {
  const sheetId = 'ab'.repeat(16)
  const owner = keyPair()
  const O = hex(owner.publicKey)
  const wO = 'a1'.repeat(32)
  let rows
  let added
  const view = {
    async get (key) { return rows.has(key) ? { key, value: rows.get(key) } : null },
    async put (key, value) { rows.set(key, value) },
    async del (key) { rows.delete(key) },
    async * createReadStream ({ gt, lt }) { for (const key of [...rows.keys()].sort()) if (key > gt && key < lt) yield { key, value: rows.get(key) } }
  }
  const base = { addWriter: async (key) => { if (key.byteLength !== 32) throw new Error('ID must be 32-bytes long'); added.push(hex(key)) } }
  const apply = (op) => m.applyMembershipOp(op, { view, base, groupId: sheetId, node: { from: { key: b4a.from(wO, 'hex') } } })
  const reset = () => {
    added = []
    rows = new Map([
      ['sheet', { sheetId, owner: O, version: 1 }],
      ['member/' + O, { identity: O, role: 'owner' }],
      ['device/' + wO, { identity: O, writerKey: wO }]
    ])
  }

  await t.test('someone joining, to edit or to view', async () => {
    for (const role of ['editor', 'viewer']) {
      for (const writerKey of BAD) {
        reset()
        const guest = keyPair()
        const { op, inviteId, seed } = m.inviteOp({ sheetId, owner, role, expiresAt: Date.now() + 60000 })
        await apply(op)
        const before = [...rows.keys()].join()
        await apply({ type: 'inviteUse', ...m.claimFor({ sheetId, inviteId, seed, identity: guest, writerKey, name: 'Guest' }) })
        assert.equal([...rows.keys()].join(), before)
        // The invite still works for a real key.
        await apply({ type: 'inviteUse', ...m.claimFor({ sheetId, inviteId, seed, identity: guest, writerKey: GOOD, name: 'Guest' }) })
        assert.equal(rows.get('member/' + hex(guest.publicKey)).role, role)
        assert.deepEqual(added, role === 'editor' ? [GOOD] : [])
      }
    }
  })

  await t.test('a new device of a member', async () => {
    for (const writerKey of BAD) {
      reset()
      const before = [...rows.keys()].join()
      await apply(m.admitOp({ device: m.deviceProof({ sheetId, identity: owner, writerKey }) }))
      assert.equal([...rows.keys()].join(), before)
      assert.deepEqual(added, [])
    }
  })

  await t.test('a role change with a bad key already stored', async () => {
    for (const writerKey of BAD) {
      reset()
      const G = hex(keyPair().publicKey)
      rows.set('member/' + G, { identity: G, role: 'viewer', v: 1 })
      rows.set('device/' + writerKey, { identity: G, writerKey })
      rows.set('device/' + GOOD, { identity: G, writerKey: GOOD })
      await apply(m.roleOp({ sheetId, owner, identity: G, role: 'editor', v: 2 }))
      assert.equal(rows.get('member/' + G).role, 'editor')
      assert.deepEqual(added, [GOOD])
    }
  })

  await t.test('deviceName, seeder and seederOff with a bad key', async () => {
    for (const bad of BAD) {
      reset()
      const before = JSON.stringify([...rows.entries()])
      await apply(m.deviceNameOp({ sheetId, identity: owner, deviceKey: bad, writerKey: wO, name: 'Laptop', at: 1, kind: 'computer' }))
      await apply(m.deviceNameOp({ sheetId, identity: owner, deviceKey: GOOD, writerKey: bad, name: 'Laptop', at: 1, kind: 'computer' }))
      await apply(m.seederOp({ sheetId, identity: owner, seederKey: bad }))
      assert.equal(JSON.stringify([...rows.entries()]), before)
      rows.set('seeder/' + GOOD, { seederKey: GOOD, addedBy: O })
      const withSeeder = JSON.stringify([...rows.entries()])
      await apply(m.seederOffOp({ sheetId, identity: owner, seederKey: bad }))
      assert.equal(JSON.stringify([...rows.entries()]), withSeeder)
    }
    reset()
    await apply(m.deviceNameOp({ sheetId, identity: owner, deviceKey: GOOD, writerKey: wO, name: 'Laptop', at: 1, kind: 'computer' }))
    assert.equal(rows.get('device/' + wO).name, 'Laptop')
    await apply(m.seederOp({ sheetId, identity: owner, seederKey: GOOD }))
    assert.ok(rows.get('seeder/' + GOOD))
    await apply(m.seederOffOp({ sheetId, identity: owner, seederKey: GOOD }))
    assert.equal(rows.get('seeder/' + GOOD), undefined)
  })
})

test('a file opens and takes edits with skipped entries in it', async (t) => {
  const testnet = await createTestnet(3)
  const engines = []
  const dir = tmpDir()
  async function start () {
    const e = createSheetEngine({ corestore: new Corestore(dir), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap }) })
    engines.push(e)
    await e.init({})
    return e
  }
  t.after(async () => {
    for (const e of engines) { try { await e.close() } catch {} }
    await testnet.destroy()
    cleanup()
  })
  let e = await start()
  const { sheetId } = await call(e, 'sheet:create', { title: 'Plan' })
  const { link } = await call(e, 'file:invite', { sheetId, role: 'editor' })
  const { inviteId, seed } = m.parseInviteLink(link)
  await e.append(sheetId, { type: 'inviteUse', ...m.claimFor({ sheetId, inviteId, seed, identity: keyPair(), writerKey: 'zz', name: 'Guest' }) })
  await call(e, 'sheet:setCell', { sheetId, row: 1, col: 1, input: 'after' })
  assert.equal((await call(e, 'file:members', { sheetId })).members.length, 1)
  await e.close()
  e = await start()
  assert.equal((await grid(e, sheetId))['1,1'], 'after')
})
