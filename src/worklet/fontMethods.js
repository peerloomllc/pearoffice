// A person's own fonts in any document, sheet or deck
// (proposals/2026-12-22-custom-fonts.md): adding one to a file, its bytes for
// drawing, taking a family out, and the fonts kept on this device to use in
// other files.
//
// The device's own list is `myfonts:<entry key>` in localDb, with the bytes in
// a local core that is never announced or shared.

const b4a = require('b4a')
const Hyperblobs = require('hyperblobs')
const model = require('../sheet/sheetModel')
const docModel = require('../doc/docModel')
const slidesModel = require('../slides/slidesModel')
const { createFileHelpers } = require('./fileMethods')
const { hashOf } = require('./pictures')
const { readFont, RESTRICTED } = require('../shared/fontFile')
const fonts = require('../shared/fonts')

const MINE = 'myfonts:'
const TOO_BIG = 'This font is too big to add. The limit is 5 MB.'
const FULL = 'This file has as many fonts as it can hold (' + fonts.MAX_FONTS + ' font files).'
const MODELS = { doc: docModel, slides: slidesModel, sheet: model }

function createFontMethods (sheets, { getPictures = () => null }) {
  const { requireEdit, commit, docFor } = createFileHelpers(sheets)

  async function editable (ctx, sheetId) {
    await requireEdit(ctx, sheetId)
    const { doc } = await docFor(sheetId)
    const m = MODELS[model.kind(doc)]
    if (!m) throw new Error('This file cannot hold fonts')
    if (m.version(doc) > m.VERSION) throw new Error('This file was made with a newer version of PearOffice. Update PearOffice to edit it.')
    return { doc, m }
  }

  // One change to the file's fonts. Its own origin, so undo in a sheet
  // leaves fonts alone.
  function change (doc, fn) {
    let update = null
    const onUpdate = (u, origin) => { if (origin === 'fonts') update = u }
    doc.on('update', onUpdate)
    try { doc.transact(() => fn(doc.getMap(fonts.MAP)), 'fonts') } finally { doc.off('update', onUpdate) }
    return update
  }

  let mineCore = null
  function mineBlobs (ctx) {
    if (!mineCore) {
      const core = ctx.store.get({ name: 'my-fonts' })
      mineCore = core.ready().then(() => new Hyperblobs(core))
      mineCore.catch(() => { mineCore = null })
    }
    return mineCore
  }

  async function mine (ctx) {
    const out = []
    for await (const { key, value } of ctx.localDb.createReadStream({ gt: MINE, lt: MINE + '~' })) out.push({ key: key.slice(MINE.length), ...value })
    return out
  }

  // Keep a font on this device. A failure here does not fail the add.
  async function keep (ctx, key, font, bytes, hash) {
    const had = (await ctx.localDb.get(MINE + key))?.value
    if (had && had.hash === hash) return
    const blobs = await mineBlobs(ctx)
    const blob = await blobs.put(bytes)
    await ctx.localDb.put(MINE + key, { familyId: key.slice(0, 16), family: font.family, blob, hash })
    if (had) await blobs.clear(had.blob).catch(() => {})
  }

  // Put one font in a file. Returns the value text in it carries.
  async function add (ctx, sheetId, bytes, familyId = null) {
    const { doc } = await editable(ctx, sheetId)
    if (!bytes.byteLength) throw new Error('This font file is empty.')
    if (bytes.byteLength > fonts.MAX_FONT_BYTES) throw new Error(TOO_BIG)
    const font = readFont(bytes)
    if (font.restricted) throw new Error(RESTRICTED)
    const hash = hashOf(bytes)
    const have = fonts.fontsIn(doc)
    // A family already here or on this device keeps its id, so a bold added
    // later joins its regular. A new one takes its first file's hash.
    const known = have.find((f) => f.family === font.family) || (await mine(ctx)).find((f) => f.family === font.family)
    const id = familyId || (known ? known.familyId : hash.slice(0, 16))
    const key = fonts.entryKey(id, font)
    const same = have.find((f) => f.key === key)
    if (!same && have.length >= fonts.MAX_FONTS) throw new Error(FULL)
    if (!same || same.hash !== hash) {
      const stored = await getPictures().put(sheetId, bytes, { max: fonts.MAX_FONT_BYTES })
      const now = await editable(ctx, sheetId)
      await commit(ctx, sheetId, change(now.doc, (map) => {
        map.set(key, { family: font.family, weight: font.variable ? '100 900' : font.bold ? '700' : '400', italic: font.italic, ref: stored.ref, hash, size: stored.size })
        const meta = now.doc.getMap('meta')
        if (now.m.version(now.doc) < now.m.FONTS_VERSION) meta.set('version', now.m.FONTS_VERSION)
      }))
    }
    await keep(ctx, key, font, bytes, hash).catch(() => {})
    return { value: fonts.fontValue(id), family: font.family }
  }

  return {
    'font:add': async ({ sheetId, bytes } = {}, ctx) => {
      if (typeof bytes !== 'string' || !bytes) throw new Error('This font file is empty.')
      if (bytes.length > Math.ceil(fonts.MAX_FONT_BYTES / 3) * 4 + 4) throw new Error(TOO_BIG)
      return add(ctx, sheetId, b4a.from(bytes, 'base64'))
    },

    // A font's bytes (base64), checked against the file's hash for it and as
    // a font before the system sees them.
    'font:get': async ({ sheetId, key } = {}) => {
      const { doc } = await docFor(sheetId)
      const f = fonts.fontsIn(doc).find((x) => x.key === key)
      if (!f) throw new Error('This font is not in the file')
      const bytes = await getPictures().get(sheetId, f.ref, f.hash, { max: fonts.MAX_FONT_BYTES })
      readFont(bytes)
      return { data: b4a.toString(bytes, 'base64') }
    },

    'font:remove': async ({ sheetId, familyId } = {}, ctx) => {
      const { doc } = await editable(ctx, sheetId)
      const keys = [...doc.getMap(fonts.MAP).keys()].filter((k) => k.startsWith(String(familyId) + '-'))
      if (!keys.length) return { changed: false }
      return commit(ctx, sheetId, change(doc, (map) => { for (const k of keys) map.delete(k) }))
    },

    // The families kept on this device: [{ familyId, family }].
    'font:mine': async (args, ctx) => {
      const by = new Map()
      for (const f of await mine(ctx)) by.set(f.familyId, f.family)
      return { fonts: [...by].map(([familyId, family]) => ({ familyId, family })).sort((a, b) => a.family.localeCompare(b.family)) }
    },

    // Copy a family kept on this device into a file.
    'font:use': async ({ sheetId, familyId } = {}, ctx) => {
      const list = (await mine(ctx)).filter((f) => f.familyId === familyId)
      if (!list.length) throw new Error('This font is not on this device')
      const blobs = await mineBlobs(ctx)
      let out = null
      for (const f of list) {
        const bytes = await blobs.get(f.blob, { wait: false })
        if (!bytes || hashOf(bytes) !== f.hash) throw new Error('This font could not be read. Add it again.')
        out = await add(ctx, sheetId, bytes, familyId)
      }
      return out
    },

    'font:forget': async ({ familyId } = {}, ctx) => {
      for (const f of (await mine(ctx)).filter((x) => x.familyId === familyId)) {
        await ctx.localDb.del(MINE + f.key)
        await (await mineBlobs(ctx)).clear(f.blob).catch(() => {})
      }
      return { ok: true }
    }
  }
}

module.exports = { createFontMethods }
