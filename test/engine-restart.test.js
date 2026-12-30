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
    if (args.busy) { const end = Date.now() + (args.busy === true ? 1e9 : args.busy); while (Date.now() < end); }
    if (method === 'init' && fs.existsSync(args.dataDir + '/copied') && !args.startOver) { process.stdout.write(JSON.stringify({ id, error: 'Invalid device file, was modified', code: 'DEVICE_FILE' }) + '\\n'); continue }
    process.stdout.write(JSON.stringify({ id, result: { pid: process.pid, method, args } }) + '\\n')
  }
})
process.stdin.on('end', () => process.exit(0))
`

function setup (t, more = {}) {
  const dir = tmpDir()
  const bundlePath = path.join(dir, 'engine.js')
  fs.writeFileSync(bundlePath, script)
  const opts = { barePath: process.execPath, bundlePath, dataDir: dir, onLog: () => {}, ...more }
  const engine = new Engine(opts)
  const states = []
  engine.on('state', ({ state }) => states.push(state))
  t.after(async () => { await engine.stop(); cleanup() })
  return { dir, engine, states, opts }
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

// An engine that is busy without end (it answers nothing, "busy" below).
test('an engine that gives no answer is ended, and its file stays closed', async (t) => {
  const { dir, engine, opts } = setup(t, { stuckAfter: 3 })
  const file = 'A'.repeat(22)
  const mark = path.join(dir, 'stuck.json')
  const seen = []
  engine.on('state', (s) => seen.push(s))
  await engine.start()
  await engine.call('sheet:view', { sheetId: 'B'.repeat(22) })
  const view = engine.call('sheet:view', { sheetId: file, busy: true }, { timeoutMs: 500 })
  const list = engine.call('sheet:list', {}, { timeoutMs: 500 })
  await assert.rejects(view, /had to start again/) // not tried a second time
  assert.deepEqual((await list).method, 'sheet:list') // asked again of the new one
  await waitFor('running', async () => engine.state === 'running')
  assert.deepEqual(seen.map((s) => [s.state, s.stuck]), [['restarting', file], ['running', file]])
  assert.deepEqual(JSON.parse(fs.readFileSync(mark, 'utf8')), { sheetId: file })
  assert.equal(new Engine(opts).stuck, file) // also when PearOffice was ended meanwhile
  engine.stuckSeen()
  assert.equal(engine.stuck, null)
  assert.ok(!fs.existsSync(mark))
})

test('slow work that ends is left alone', async (t) => {
  const { dir, engine } = setup(t, { stuckAfter: 6 })
  await engine.start()
  const first = await engine.call('sheet:list')
  const slow = await engine.call('sheet:view', { sheetId: 'C'.repeat(22), busy: 3000 }, { timeoutMs: 500 })
  assert.equal(slow.pid, first.pid)
  // A person who has not answered yet: the engine itself still does.
  engine._worklet.waiting.set('person', 'D'.repeat(22))
  await new Promise((resolve) => setTimeout(resolve, 9000))
  assert.equal((await engine.call('sheet:list')).pid, first.pid)
  assert.equal(engine.stuck, null)
  assert.ok(!fs.existsSync(path.join(dir, 'stuck.json')))
})
