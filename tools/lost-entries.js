// A device goes back to data from before it opened a file, keeps its device
// key, opens the file again and writes. Two real engines on a private network.
//
//   node tools/lost-entries.js [linked|creator|older] [now|later]
//
// linked:  the device that lost the file did not make it
// creator: it made the file
// older:   it still has the file, but not its latest entries
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const b4a = require('b4a')
const { createSheetEngine } = require('../src/worklet/engine')
const { waitFor, call, grid } = require('../test/helpers')

// On disk: /tmp can be in memory.
const ROOT = path.join(os.homedir(), '.cache', 'pearoffice-tests')
fs.mkdirSync(ROOT, { recursive: true })
const home = fs.mkdtempSync(path.join(ROOT, 'lost-'))
process.on('exit', () => fs.rmSync(home, { recursive: true, force: true }))
const tmpDir = () => fs.mkdtempSync(path.join(home, 'd-'))

const MODE = process.argv[2] || 'linked'
const WHEN = process.argv[3] || 'now'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hex = (b) => b4a.toString(b, 'hex')
let failed = 0
const check = (label, ok) => { if (!ok) failed++; console.log((ok ? 'ok   ' : 'FAIL ') + label) }
const seen = (fn, timeout = 20000) => waitFor('', fn, { timeout }).then(() => true, () => false)

// Put a copy back, but keep the store's marker file: it refuses a copied one.
function restore (copy, dir) {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])
  for (const f of walk(dir)) if (path.basename(f) !== 'CORESTORE') fs.rmSync(f)
  for (const f of walk(copy)) {
    if (path.basename(f) === 'CORESTORE') continue
    const to = path.join(dir, path.relative(copy, f))
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(f, to)
  }
}

async function main () {
  const testnet = await createTestnet(3)
  let conflicts = 0
  const log = console.log
  console.log = (...a) => { if (/conflict/i.test(a.join(' '))) conflicts++; if (process.env.VERBOSE || /^(ok|FAIL|--)/.test(String(a[0]))) log(...a) }
  const mk = async (dir) => {
    const e = createSheetEngine({ corestore: new Corestore(dir), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap }), keyringGapMs: 500 })
    await e.init({})
    return e
  }
  const dirA = tmpDir()
  const dirB = tmpDir()
  const A = await mk(dirA)
  const { link } = await call(A, 'link:start')
  let B = await mk(dirB)
  await call(B, 'link:join', { link })
  await B.close()
  B = await mk(dirB)
  await sleep(3000)

  const copy = tmpDir()
  const snapshot = async () => { await B.close(); fs.cpSync(dirB, copy, { recursive: true }); B = await mk(dirB) }
  if (MODE !== 'older') await snapshot()
  const id = (await call(MODE === 'creator' ? B : A, 'sheet:create', { title: 'T' })).sheetId
  const has = (e) => e.bases.get(id)?.writable === true
  const set = (e, row, input) => call(e, 'sheet:setCell', { sheetId: id, row, col: 1, input })
  const cell = async (e, row) => (await grid(e, id))[row + ',1']
  check('both devices have the file', await seen(() => has(A) && has(B)))
  await set(B, 1, 'b1')
  check('first entry arrives', await seen(async () => await cell(A, 1) === 'b1'))
  if (MODE === 'older') await snapshot()
  for (const n of [2, 3, 4]) await set(B, n, 'b' + n)
  check('entries arrive', await seen(async () => await cell(A, 4) === 'b4'))
  const before = hex(B.bases.get(id).local.key)
  await sleep(500)
  await B.close()
  restore(copy, dirB)

  B = await mk(dirB)
  check('the file is back and may be edited', await seen(() => has(B), 40000))
  if (WHEN === 'later') await sleep(6000)
  else await seen(async () => (await call(B, 'sheet:view', { sheetId: id })).myRole === 'owner')
  console.log('-- same key: ' + (hex(B.bases.get(id).local.key) === before) + ', own log ' + B.bases.get(id).local.length)
  const wrote = await Promise.race([set(B, 5, 'b5').then(() => true, (e) => { console.log('-- write: ' + e.message); return false }), sleep(15000).then(() => 'hangs')])
  check('a new entry is saved', wrote === true)
  check('the new entry arrives', await seen(async () => await cell(A, 5) === 'b5'))
  check('the lost entries are back', await seen(async () => await cell(B, 4) === 'b4' && await cell(B, 1) === 'b1'))
  await set(A, 6, 'a6').catch(() => {})
  check('entries still reach the device', await seen(async () => await cell(B, 6) === 'a6'))
  await set(B, 7, 'b7').catch(() => {})
  check('and leave it', await seen(async () => await cell(A, 7) === 'b7'))
  console.log('-- conflicts ' + conflicts + ', failed ' + failed)
  setTimeout(() => process.exit(failed ? 1 : 0), 100)
}
main().catch((e) => { console.error('FAIL ' + e.stack); process.exit(1) })
