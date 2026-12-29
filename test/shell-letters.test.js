// Text from the sync engine or the seeder reaches the desktop whole: a letter
// of several bytes can be cut by the edge of a chunk (desktop/worklet.js,
// desktop/seeder-process.js).

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tmpDir, cleanup } = require('./helpers')
const { Worklet } = require('../desktop/worklet')
const { SeederProcess } = require('../desktop/seeder-process')

const TEXT = 'é€漢字🍐'.repeat(50)

// Answers every call with TEXT, a few bytes at a time.
const script = `
const TEXT = ${JSON.stringify(TEXT)}
let queue = Promise.resolve()
const send = (msg) => {
  const bytes = Buffer.from(JSON.stringify(msg) + '\\n')
  queue = queue.then(async () => {
    for (let i = 0; i < bytes.length; i += 5) {
      process.stdout.write(bytes.subarray(i, i + 5))
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
  })
}
let buf = ''
process.stdin.on('data', (d) => {
  buf += d
  const lines = buf.split('\\n')
  buf = lines.pop()
  for (const line of lines) send({ id: JSON.parse(line).id, result: TEXT })
})
process.stdin.on('end', () => process.exit(0))
if (process.argv.includes('--ipc')) send({ event: 'ready', data: { seederKey: TEXT } })
`

test('letters cut by a chunk arrive whole', async (t) => {
  const dir = tmpDir()
  const bundlePath = path.join(dir, 'echo.js')
  fs.writeFileSync(bundlePath, script)
  const opts = { barePath: process.execPath, bundlePath, dataDir: dir }
  const worklet = new Worklet(opts)
  const seeder = new SeederProcess(opts)
  t.after(async () => {
    if (worklet._proc) worklet._proc.stdin.end()
    await seeder.stop()
    cleanup()
  })
  await worklet.start()
  assert.equal(await worklet.call('any'), TEXT)
  await seeder.start()
  assert.equal(seeder.seederKey, TEXT)
  assert.equal(await seeder.call('any'), TEXT)
})
