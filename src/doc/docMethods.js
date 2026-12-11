// The document's IPC methods (proposals/2026-10-06-documents.md), run in the
// worklet. The editor in the UI keeps its own copy of the Yjs doc: it loads
// the whole state with doc:state, sends its edits as Yjs updates with
// doc:update and gets everyone else's as doc:updated events (sheets.js).
// The file-wide methods (title, sharing, roles, tidy up) are file:* ones.

const b4a = require('b4a')
const Y = require('yjs')
const model = require('../sheet/sheetModel')
const docModel = require('./docModel')
const m = require('../worklet/membership')
const { createFileHelpers } = require('../worklet/fileMethods')
const { MIMES, TOO_BIG, MAX_BYTES } = require('../worklet/pictures')
const { newId } = require('../shared/ids')

const hex = (buf) => b4a.toString(buf, 'hex')

function createDocMethods (sheets, { getJoin, getPictures }) {
  const { profileName, requireEdit, commit, docFor, replicaState, replicaUpdate } = createFileHelpers(sheets)

  async function useVersion (ctx, sheetId, v) {
    await requireEdit(ctx, sheetId)
    const { doc } = await docFor(sheetId)
    if (model.kind(doc) !== 'doc') throw new Error('Not a document')
    if (docModel.version(doc) >= v) return { version: docModel.version(doc) }
    await commit(ctx, sheetId, docModel.capture(doc, () => docModel.raiseVersion(doc, v)))
    return { version: v }
  }

  async function editableDoc (ctx, sheetId) {
    await requireEdit(ctx, sheetId)
    const { doc } = await docFor(sheetId)
    if (model.kind(doc) !== 'doc') throw new Error('Not a document')
    return doc
  }

  const methods = {
    'doc:create': async ({ title = 'Untitled document' } = {}, ctx) => {
      const { groupId } = await ctx.createGroup({ name: title, derivedWriter: true })
      const base = ctx.bases.get(groupId)
      const e = sheets.entryFor(groupId)
      e.loading = Promise.resolve()
      const update = docModel.initDoc(e.guarded.doc, { title })
      for (const op of m.foundingOps({ sheetId: groupId, identity: ctx.identity, writerKey: hex(base.local.key), name: await profileName(ctx), linkedDevices: await ctx.engine.linkedDevices(), manifestVersion: ctx.store.manifestVersion })) {
        await ctx.append(groupId, op)
      }
      if (getJoin()) getJoin().addSheet(groupId)
      await commit(ctx, groupId, update)
      await sheets.attach(groupId)
      return { sheetId: groupId }
    },

    // The whole document, for the editor's copy (replicaState).
    'doc:state': ({ sheetId, withState = true }, ctx) =>
      replicaState(ctx, sheetId, { withState, newer: (doc) => docModel.version(doc) > docModel.VERSION }),

    // An edit from the editor, as a Yjs update (replicaUpdate).
    'doc:update': ({ sheetId, update }, ctx) => replicaUpdate(ctx, sheetId, update, 'doc', 'a document'),

    // The editor put an @ chip in the document
    // (proposals/2026-10-26-document-chips.md): it moves to the schema
    // version with chips, so older builds open it read-only.
    'doc:useChips': ({ sheetId } = {}, ctx) => useVersion(ctx, sheetId, docModel.CHIPS_VERSION),

    // The same for the first dropdown
    // (proposals/2026-10-29-document-dropdowns.md).
    'doc:useDropdowns': ({ sheetId } = {}, ctx) => useVersion(ctx, sheetId, docModel.DROPDOWNS_VERSION),

    // And for the first picture group
    // (proposals/2026-12-01-picture-snapping.md).
    'doc:usePictureGroups': ({ sheetId } = {}, ctx) => useVersion(ctx, sheetId, docModel.PICTURE_GROUPS_VERSION),

    // And for the first page break
    // (proposals/2026-12-04-document-page-layout.md).
    'doc:usePageBreaks': ({ sheetId } = {}, ctx) => useVersion(ctx, sheetId, docModel.PAGE_BREAKS_VERSION),

    // And for the first columns block
    // (proposals/2026-12-08-document-columns.md).
    'doc:useColumns': ({ sheetId } = {}, ctx) => useVersion(ctx, sheetId, docModel.COLUMNS_VERSION),

    // Comments (proposals/2026-12-04-document-comments.md): by editors and
    // the owner, the author this device's member identity, as in sheets. A
    // new thread returns its id; the editor then marks the text with it.
    'doc:addComment': async ({ sheetId, parent = null, text } = {}, ctx) => {
      const doc = await editableDoc(ctx, sheetId)
      const id = newId()
      await commit(ctx, sheetId, docModel.addComment(doc, { id, parent: parent ? String(parent) : null, author: hex(ctx.identity.publicKey), text, at: Date.now() }))
      return { commentId: id }
    },
    'doc:editComment': async ({ sheetId, id, text } = {}, ctx) => {
      const doc = await editableDoc(ctx, sheetId)
      return commit(ctx, sheetId, docModel.editComment(doc, String(id), hex(ctx.identity.publicKey), text, Date.now()))
    },
    // { gone } when the whole thread went, so the editor takes its mark off.
    'doc:deleteComment': async ({ sheetId, id } = {}, ctx) => {
      const doc = await editableDoc(ctx, sheetId)
      const { update, gone } = docModel.deleteComment(doc, String(id), hex(ctx.identity.publicKey))
      await commit(ctx, sheetId, update)
      return { gone }
    },
    'doc:resolveComment': async ({ sheetId, id, resolved } = {}, ctx) => {
      const doc = await editableDoc(ctx, sheetId)
      return commit(ctx, sheetId, docModel.resolveComment(doc, String(id), !!resolved))
    },

    // A picture for the document (proposals/2026-10-06-document-images.md):
    // stored in this device's picture core for the file, and the document
    // moves to the schema version with pictures. Returns the image node's
    // reference attributes; the editor inserts the node. `replace`: point
    // image nodes with that ref here instead (an import's placeholders).
    'doc:addPicture': async ({ sheetId, bytes, mime, width, height, replace } = {}, ctx) => {
      await requireEdit(ctx, sheetId)
      const { doc } = await docFor(sheetId)
      if (model.kind(doc) !== 'doc') throw new Error('Not a document')
      if (!MIMES.includes(mime)) throw new Error('This kind of picture cannot be added.')
      if (typeof bytes !== 'string' || !bytes) throw new Error('This picture is empty.')
      if (bytes.length > Math.ceil(MAX_BYTES / 3) * 4 + 4) throw new Error(TOO_BIG)
      const data = b4a.from(bytes, 'base64')
      const stored = await getPictures().put(sheetId, data)
      const attrs = { ref: stored.ref, hash: stored.hash, mime, w: Math.max(1, Math.round(Number(width)) || 1), h: Math.max(1, Math.round(Number(height)) || 1) }
      const update = docModel.capture(doc, () => {
        docModel.raiseVersion(doc, docModel.PICTURES_VERSION)
        if (!replace) return
        for (const node of docModel.images(doc)) {
          if (node.getAttribute('ref') !== String(replace)) continue
          for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
        }
      })
      await commit(ctx, sheetId, update)
      return { ...attrs, size: stored.size }
    },

    // A picture's bytes (base64), checked against the hash the document
    // holds for it (or the one given).
    'doc:picture': async ({ sheetId, ref, hash } = {}, ctx) => {
      const { doc } = await docFor(sheetId)
      if (!hash) {
        const node = docModel.images(doc).find((n) => n.getAttribute('ref') === ref)
        if (!node) throw new Error('This picture is not in the document')
        hash = node.getAttribute('hash')
      }
      const bytes = await getPictures().get(sheetId, ref, hash)
      return { data: b4a.toString(bytes, 'base64') }
    },

    // A new document made from a file. The UI turns the file into the
    // document's body as one Yjs update; it goes in the guarded way like any
    // edit, and commit splits it into edits under the size limit.
    'doc:import': async ({ title = 'Imported document', update } = {}, ctx) => {
      if (typeof update !== 'string' || !update) throw new Error('Nothing to import')
      const bytes = b4a.from(update, 'base64')
      // Checked before the document is made, so a bad file leaves nothing.
      const scratch = new Y.Doc()
      try { Y.applyUpdate(scratch, bytes) } catch { throw new Error('This file could not be read') } finally { scratch.destroy() }
      const { sheetId } = await methods['doc:create']({ title: String(title) }, ctx)
      const { e } = await docFor(sheetId)
      if (!e.guarded.apply(bytes, 'ui')) throw new Error('This file could not be read')
      await commit(ctx, sheetId, bytes)
      // A file with page breaks (a .docx or .odt) needs version 6.
      if (docModel.hasNode(e.guarded.doc, docModel.PAGE_BREAK)) await commit(ctx, sheetId, docModel.capture(e.guarded.doc, () => docModel.raiseVersion(e.guarded.doc, docModel.PAGE_BREAKS_VERSION)))
      // One with comments, version 7.
      if (docModel.hasComments(e.guarded.doc)) await commit(ctx, sheetId, docModel.capture(e.guarded.doc, () => docModel.raiseVersion(e.guarded.doc, docModel.COMMENTS_VERSION)))
      // One with columns, version 8.
      if (docModel.hasNode(e.guarded.doc, docModel.COLUMNS)) await commit(ctx, sheetId, docModel.capture(e.guarded.doc, () => docModel.raiseVersion(e.guarded.doc, docModel.COLUMNS_VERSION)))
      return { sheetId }
    }
  }
  return methods
}

module.exports = { createDocMethods }
