// The desktop starts a stopped sync engine again and sends the save it was
// busy with once more (desktop/engine.js). A stand-in engine, stopped for real.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tmpDir, cleanup, waitFor } = require('./helpers')
const { Engine } = require('../desktop/engine')

// Answers with the process id. "die" in args.when: stops without an answer
// while the file args.when exists, and removes it.
const script = `
const fs = require('node:fs')
let buf = ''
process.stdin.on('data', (d) => {
  buf += d
  const lines = buf.split('\\n')
  buf = lines.pop()
  for (const line of lines) {
    const { id, method, args } = JSON.parse(line)
    if (args.when && fs.existsSync(args.when)) { fs.rmSync(args.when); process.exit(3) }
    if (method === 'always') process.exit(4)
    if (method === 'init' && fs.existsSync(args.dataDir + '/copied') && !args.startOver) { process.stdout.write(JSON.stringify({ id, error: 'Invalid device file, was modified', code: 'DEVICE_FILE' }) + '\\n'); continue }
    process.stdout.write(JSON.stringify({ id, result: { pid: process.pid, method, args } }) + '\\n')
  }
})
process.stdin.on('end', () => process.exit(0))
`

function setup (t) {
  const dir = tmpDir()
  const bundlePath = path.join(dir, 'engine.js')
  fs.writeFileSync(bundlePath, script)
  const engine = new Engine({ barePath: process.execPath, bundlePath, dataDir: dir, onLog: () => {} })
  const states = []
  engine.on('state', ({ state }) => states.push(state))
  t.after(async () => { await engine.stop(); cleanup() })
  return { dir, engine, states }
}

test('a stopped engine starts again, and calls wait for it', async (t) => {
  const { dir, engine, states } = setup(t)
  await engine.start()
  const first = await engine.call('sheet:list')
  const when = path.join(dir, 'die')

  fs.writeFileSync(when, '')
  const save = engine.call('doc:update', { when, update: 'abc' })
  const saved = await save
  assert.equal(saved.args.update, 'abc')
  assert.notEqual(saved.pid, first.pid)
  assert.deepEqual(states, ['restarting', 'running'])

  // Not something to do twice: it says so instead.
  fs.writeFileSync(when, '')
  const row = engine.call('sheet:insertRows', { when })
  await assert.rejects(row, /had to start again/)
  // Asked while it is down: waits.
  assert.equal(engine.state, 'restarting')
  assert.equal((await engine.call('sheet:insertRows', { at: 1 })).args.at, 1)
})

test('after three stops it waits for the Restart button', async (t) => {
  const { engine, states } = setup(t)
  await engine.start()
  for (let i = 0; i < 3; i++) await assert.rejects(engine.call('always'), /had to start again/)
  await waitFor('stopped', async () => engine.state === 'stopped')
  let answered = false
  const later = engine.call('doc:update', { update: 'kept' }).then((r) => { answered = true; return r })
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(answered, false)
  await engine.restart()
  assert.equal((await later).args.update, 'kept')
  assert.equal(states.at(-1), 'running')
})

test('quitting does not start it again', async (t) => {
  const { engine, states } = setup(t)
  await engine.start()
  await engine.stop()
  assert.deepEqual(states, [])
})

test('a copied data folder is told apart, and can be set aside', async (t) => {
  const { dir, engine } = setup(t)
  fs.writeFileSync(path.join(dir, 'copied'), '')
  await assert.rejects(engine.start(), /copied from another computer/)
  assert.equal(engine.copied, true)
  await assert.rejects(engine.call('sheet:list'), /copied from another computer/)
  await engine.startOver()
  assert.equal(engine.copied, false)
  assert.equal((await engine.call('sheet:list')).method, 'sheet:list')
})
