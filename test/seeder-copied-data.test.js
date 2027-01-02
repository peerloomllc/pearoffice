// SeederProcess reports copied data (DEVICE_FILE) cleanly instead of telling
// the user to turn it off and on again.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { SeederProcess } = require('../desktop/seeder-process')
const { tmpDir, cleanup } = require('./helpers')

test('SeederProcess reports DEVICE_FILE as COPIED and handles normal exits and ready', async (t) => {
  const dir = tmpDir()
  t.after(cleanup)

  const copiedScript = path.join(dir, 'copied.js')
  fs.writeFileSync(copiedScript, "process.stdout.write(JSON.stringify({ event: 'startError', data: { code: 'DEVICE_FILE', message: 'copied' } }) + '\\n'); process.exit(1)\n")
  const sCopied = new SeederProcess({ barePath: process.execPath, bundlePath: copiedScript, dataDir: dir })
  await assert.rejects(sCopied.start(), (err) => {
    assert.equal(err.code, 'COPIED')
    assert.match(err.message, /copied from another computer/)
    return true
  })
  assert.equal(sCopied.copied, true)

  const failScript = path.join(dir, 'fail.js')
  fs.writeFileSync(failScript, 'process.exit(1)\n')
  const sFail = new SeederProcess({ barePath: process.execPath, bundlePath: failScript, dataDir: dir })
  await assert.rejects(sFail.start(), /Turn it off and on again/)
  assert.equal(sFail.copied, false)

  const key = 'a'.repeat(64)
  const readyScript = path.join(dir, 'ready.js')
  fs.writeFileSync(readyScript, `process.stdout.write(JSON.stringify({ event: 'ready', data: { seederKey: '${key}' } }) + '\\n'); process.stdin.on('end', () => process.exit(0)); process.stdin.resume()\n`)
  const sReady = new SeederProcess({ barePath: process.execPath, bundlePath: readyScript, dataDir: dir })
  const info = await sReady.start()
  assert.equal(info.seederKey, key)
  assert.equal(sReady.copied, false)
  await sReady.stop()
})
