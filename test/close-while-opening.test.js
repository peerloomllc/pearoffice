// Closing an engine while files are still opening. Core's close closes only
// the files that finished opening; one still opening when the store closed
// failed inside Autobase ("AssertionError" at autoRecover) after the test
// ended. That made sync tests fail at random under load (2026-12-05).

const test = require('node:test')
const assert = require('node:assert/strict')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const { tmpDir, cleanup, call } = require('./helpers')

test('closing while files are still opening leaves nothing running', async (t) => {
  const testnet = await createTestnet(3)
  const mkSwarm = ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap })
  const A = createSheetEngine({ corestore: new Corestore(tmpDir()), createSwarm: mkSwarm })
  await A.init({})
  t.after(async () => {
    await A.close()
    await testnet.destroy()
    cleanup()
  })
  const invites = []
  for (let i = 0; i < 5; i++) {
    const { sheetId } = await call(A, 'sheet:create', { title: 'File ' + i })
    const rec = (await A.localDb.get('groups:joined:' + sheetId)).value
    invites.push(defaultEncodeInvite({ groupId: sheetId, groupKey: rec.groupKey, encryptionKey: rec.encryptionKey, bootstrap: rec.bootstrap, name: 'x' }))
  }
  // As own-devices does when another device lists its files, then closed
  // at once, after a few different short waits.
  for (let round = 0; round < 10; round++) {
    const B = createSheetEngine({ corestore: new Corestore(tmpDir()), createSwarm: mkSwarm })
    await B.init({})
    for (const inviteKey of invites) B.joinGroup({ inviteKey }).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, round * 3))
    await B.close()
    await assert.rejects(B.joinGroup({ inviteKey: invites[0] }), /closing/)
  }
  // Time for any late failure to show while the test still runs.
  await new Promise((resolve) => setTimeout(resolve, 2000))
})
