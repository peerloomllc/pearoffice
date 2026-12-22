// A person's own fonts in a file (proposals/2026-12-22-custom-fonts.md):
// reading and refusing font files, adding, using, removing, the schema version,
// a tidy-up, a template, another person's device and the names in saved files.
// Fixtures: Caladea (Apache License 2.0), cut down to ASCII. Only strings,
// numbers and booleans are compared.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Y = require('yjs')
const b4a = require('b4a')
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const createTestnet = require('@hyperswarm/testnet')
const { createSheetEngine } = require('../src/worklet/engine')
const { createSeeder } = require('../src/seeder/seeder')
const { hashOf, parseRef } = require('../src/worklet/pictures')
const { readFont } = require('../src/shared/fontFile')
const fonts = require('../src/shared/fonts')
const { tmpDir, cleanup, waitFor, call } = require('./helpers')

const REGULAR = fs.readFileSync(path.join(__dirname, 'fixtures', 'Caladea-Regular.ttf'))
const BOLD = fs.readFileSync(path.join(__dirname, 'fixtures', 'Caladea-Bold.ttf'))
const b64 = (b) => b4a.toString(b, 'base64')
const tableAt = (font, tag) => { for (let i = 0; i < font.readUInt16BE(4); i++) if (font.toString('latin1', 12 + i * 16, 16 + i * 16) === tag) return 12 + i * 16 }

test('a font file is named, and a damaged or restricted one is caught', () => {
  const r = readFont(REGULAR)
  assert.equal([r.family, r.bold, r.italic, r.variable, r.restricted].join('|'), 'Caladea|false|false|false|false')
  assert.equal(readFont(BOLD).bold, true)
  const bad = /not a \.ttf or \.otf font/
  assert.throws(() => readFont(b4a.from('hello')), bad)
  assert.throws(() => readFont(b4a.alloc(4000)), bad)
  assert.throws(() => readFont(REGULAR.subarray(0, REGULAR.length - 2000)), bad) // cut short
  const noGlyphs = b4a.from(REGULAR)
  noGlyphs.write('XXXX', tableAt(noGlyphs, 'glyf'), 'latin1')
  assert.throws(() => readFont(noGlyphs), bad)
  const locked = b4a.from(REGULAR)
  locked.writeUInt16BE(2, locked.readUInt32BE(tableAt(locked, 'OS/2') + 8) + 8)
  assert.equal(readFont(locked).restricted, true)
})

test('only well-formed entries count, and only 12', () => {
  const doc = new Y.Doc()
  const map = doc.getMap('fonts')
  const v = { family: 'A\u202e', ref: 'x', hash: 'a'.repeat(64), size: 1 }
  map.set('0123456789abcdef-400', v)
  map.set('nope', v)
  map.set('0123456789abcdef-999', v)
  map.set('1123456789abcdef-400', { ...v, hash: 'z' })
  assert.equal(fonts.fontsIn(doc).map((f) => f.key + f.family).join(), '0123456789abcdef-400A')
  for (let i = 0; i < 20; i++) map.set('a'.repeat(14) + String(10 + i) + '-700i', v)
  assert.equal(fonts.fontsIn(doc).length, 12)
  assert.equal(fonts.valueFromCss('"po-0123456789abcdef", serif'), 'font:0123456789abcdef')
  assert.equal(fonts.valueFromCss('serif'), null)
  assert.equal(fonts.cssFamily('font:x;color:red'), null)
})

const later = (engines, testnet, seeder) => async () => {
  for (const e of engines) await e.close()
  if (seeder) await seeder.close()
  await testnet.destroy()
  cleanup()
}
async function open (testnet, dir = tmpDir()) {
  const e = createSheetEngine({ corestore: new Corestore(dir), createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap: testnet.bootstrap }) })
  await e.init({})
  return e
}

test('fonts in a document, a sheet and a deck on one device', async (t) => {
  const testnet = await createTestnet(3)
  const engines = []
  t.after(later(engines, testnet))
  const e = await open(testnet)
  engines.push(e)
  const add = (sheetId, font) => call(e, 'font:add', { sheetId, bytes: b64(font) })

  const doc = (await call(e, 'doc:create', { title: 'D' })).sheetId
  const state = (id, kind) => call(e, kind + ':state', { sheetId: id })
  assert.equal((await state(doc, 'doc')).version, 1)
  await assert.rejects(add(doc, b4a.from('not a font at all')), /not a \.ttf/)
  await assert.rejects(add(doc, b4a.alloc(5 * 1024 * 1024 + 1)), /limit is 5 MB/)
  const locked = b4a.from(REGULAR)
  locked.writeUInt16BE(2, locked.readUInt32BE(tableAt(locked, 'OS/2') + 8) + 8)
  await assert.rejects(add(doc, locked), /licence/)
  assert.equal((await state(doc, 'doc')).version, 1)

  const a = await add(doc, REGULAR)
  const b = await add(doc, BOLD)
  assert.equal(a.value === b.value, true) // one family
  const s = await state(doc, 'doc')
  assert.equal(s.version + '|' + s.newer, '9|false')
  const copy = new Y.Doc()
  Y.applyUpdate(copy, b4a.from(s.state, 'base64'))
  const list = fonts.fontsIn(copy)
  assert.equal(list.map((f) => f.family + f.weight).join(), 'Caladea400,Caladea700')
  assert.equal(hashOf(b4a.from((await call(e, 'font:get', { sheetId: doc, key: list[0].key })).data, 'base64')), hashOf(REGULAR))

  // Kept on the device: another file can use the whole family.
  const mine = (await call(e, 'font:mine')).fonts
  assert.equal(mine.map((f) => f.family).join(), 'Caladea')
  const deck = (await call(e, 'slides:create', { title: 'S' })).sheetId
  assert.equal((await state(deck, 'slides')).version, 1)
  assert.equal((await call(e, 'font:use', { sheetId: deck, familyId: mine[0].familyId })).value, a.value)
  const d = await state(deck, 'slides')
  assert.equal(d.version + '|' + d.newer, '2|false')

  const sheet = (await call(e, 'sheet:create', { title: 'T' })).sheetId
  await call(e, 'sheet:setCell', { sheetId: sheet, row: 1, col: 1, input: 'Hello' })
  await call(e, 'font:use', { sheetId: sheet, familyId: mine[0].familyId })
  await call(e, 'sheet:setFormat', { sheetId: sheet, row: 1, col: 1, patch: { font: a.value } })
  const v = await call(e, 'sheet:view', { sheetId: sheet })
  assert.equal(v.newer + '|' + v.fonts.length + '|' + (v.cells[0].fmt.font === a.value), 'false|2|true')
  assert.equal((await call(e, 'sheet:dump', { sheetId: sheet })).tabs[0].cells[0].fmt.font, 'Caladea')
  // Undo takes back the format, not the font.
  await call(e, 'sheet:undo', { sheetId: sheet })
  const u = await call(e, 'sheet:view', { sheetId: sheet })
  assert.equal(u.fonts.length + '|' + String(u.cells[0].fmt.font), '2|undefined')

  // A template's copy has the font under its own key.
  await call(e, 'file:setTemplate', { sheetId: doc, template: true })
  const made = (await call(e, 'file:fromTemplate', { sheetId: doc })).sheetId
  assert.equal(hashOf(b4a.from((await call(e, 'font:get', { sheetId: made, key: list[1].key })).data, 'base64')), hashOf(BOLD))

  // Tidying up a sheet carries them.
  const moved = (await call(e, 'file:compact', { sheetId: sheet })).sheetId
  const mv = await call(e, 'sheet:view', { sheetId: moved })
  assert.equal(mv.fonts.length + '|' + (parseRef(mv.fonts[0].ref).key === parseRef(v.fonts[0].ref).key), '2|false')
  assert.equal(hashOf(b4a.from((await call(e, 'font:get', { sheetId: moved, key: mv.fonts[0].key })).data, 'base64')), hashOf(REGULAR))

  await call(e, 'font:remove', { sheetId: moved, familyId: mine[0].familyId })
  assert.equal((await call(e, 'sheet:view', { sheetId: moved })).fonts.length, 0)
  await call(e, 'font:forget', { familyId: mine[0].familyId })
  assert.equal((await call(e, 'font:mine')).fonts.length, 0)
})

test('another person gets the font from the seeder alone', async (t) => {
  const testnet = await createTestnet(3)
  const engines = []
  const seeder = await createSeeder({ dataDir: tmpDir(), bootstrap: testnet.bootstrap })
  t.after(later(engines, testnet, seeder))
  const owner = await open(testnet)
  engines.push(owner)
  const dir = tmpDir()
  let guest = await open(testnet, dir)
  await call(owner, 'seeder:pair', { link: seeder.openPairing().link })
  const { sheetId } = await call(owner, 'sheet:create', { title: 'Shared' })
  const { link } = await call(owner, 'file:invite', { sheetId })
  await call(guest, 'file:join', { link })
  await waitFor('the guest to be in', async () => !!guest.bases.get(sheetId)?.writable)
  await waitFor('the guest to know the seeder', async () => { for await (const { key } of guest.bases.get(sheetId).view.createReadStream({ gt: 'seeder/', lt: 'seeder/~' })) return !!key; return false })
  await guest.close()

  await call(owner, 'font:add', { sheetId, bytes: b64(REGULAR) })
  const f = (await call(owner, 'sheet:view', { sheetId })).fonts[0]
  const { key, id } = parseRef(f.ref)
  await waitFor('the seeder to hold the font', async () => {
    if (!(await seeder.peer.db.getCoreRecord(b4a.from(key, 'hex')))) return false
    const c = seeder.peer.store.get({ key: b4a.from(key, 'hex') })
    await c.ready()
    const ok = c.contiguousLength >= id.blockOffset + id.blockLength
    await c.close()
    return ok
  }, { timeout: 60000 })
  await new Promise((resolve) => setTimeout(resolve, 3000)) // the sheet's own cores too
  engines.pop()
  await owner.close()

  guest = await open(testnet, dir)
  engines.push(guest)
  await waitFor('the font from the seeder', async () => {
    const got = (await call(guest, 'sheet:view', { sheetId })).fonts[0]
    return hashOf(b4a.from((await call(guest, 'font:get', { sheetId, key: got.key })).data, 'base64')) === hashOf(REGULAR)
  }, { timeout: 60000 })
})

test('.docx and .odt carry the name; the page carries the font', async () => {
  const { Window } = require('happy-dom')
  const fflate = require('fflate')
  globalThis.window = new Window()
  globalThis.document = window.document
  window.pearoffice = { call: async () => ({ data: b64(REGULAR) }), on: () => () => {} }
  const f = await import(path.join(__dirname, '..', 'src', 'ui', 'doc', 'docFiles.js'))
  const { toOdt } = await import(path.join(__dirname, '..', 'src', 'ui', 'doc', 'odt.js'))
  const { embedFonts } = await import(path.join(__dirname, '..', 'src', 'ui', 'fileFonts.js'))
  const id = '0123456789abcdef'
  const list = [{ key: id + '-400', familyId: id, family: 'My, "Font"', weight: '400', italic: false, ref: 'r', hash: 'h' }]
  const json = () => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi', marks: [{ type: 'textStyle', attrs: { fontFamily: 'font:' + id } }] }] }] })
  const html = f.toHtml(json(), 'T')
  assert.equal(html.includes('font-family: po-' + id), true)
  const page = await embedFonts(html, 's', list)
  assert.equal(page.includes('@font-face{font-family:po-' + id) && page.includes(b64(REGULAR)), true)
  assert.equal((await embedFonts('<head></head>', 's', list)), '<head></head>') // not used, not put in
  const named = fonts.nameFonts(json(), list)
  assert.equal(/My  +Font/.test(fflate.strFromU8(fflate.unzipSync(await f.toDocx(named, 'T'))['word/document.xml'])), true)
  assert.equal(/My  +Font/.test(fflate.strFromU8(fflate.unzipSync(toOdt(named, 'T'))['content.xml'])), true)
  assert.equal(fonts.nameFonts(json(), []).content[0].content[0].marks[0].attrs.fontFamily, null)
})
