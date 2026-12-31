// IPC methods that work for any kind of file (proposals/2026-10-06-documents.md,
// "Code"): the file list, sharing, roles, removal, tidy up, joining, the
// title, profiles and the donation nudge. Each one is registered as `file:`
// and, for the existing UI, under its old `sheet:` name too.

const b4a = require('b4a')
const model = require('../sheet/sheetModel')
const m = require('./membership')
const { yOps, fileOps } = require('./yOps')
const { hasPictures, missingLabel } = require('./pictures')
const { cleanShared } = require('./tags')
const mediaModel = require('../media/mediaModel')
const { shownText, NAME_MAX, NOT_HERE } = require('../shared/text')

const DONATE_AFTER_MS = 14 * 24 * 3600 * 1000
const INVITE_HOURS = 24
const ACCESS_MS = 2000 // longest wait for edit access to come back

const hex = (buf) => b4a.toString(buf, 'hex')

// Helpers shared with each file kind's own methods.
// How many people a file card shows as faces.
const FIRST_PEOPLE = 4

function createFileHelpers (sheets) {
  async function profileName (ctx) {
    const p = await ctx.localDb.get('profile')
    return (p && p.value && p.value.name) || ''
  }

  async function viewGet (ctx, sheetId, key) {
    const base = ctx.bases.get(sheetId)
    if (!base) throw new Error(NOT_HERE)
    await base.ready()
    const node = await base.view.get(key)
    return node ? node.value : null
  }

  // Who owns a file, how many people are in it and the first few of them
  // (the owner first), for the file list.
  async function peopleOf (ctx, sheetId) {
    const base = ctx.bases.get(sheetId)
    if (!base) return {}
    try {
      await base.ready()
      const sheet = (await base.view.get('sheet'))?.value
      let people = 0
      let owner = null
      let myRole
      const me = hex(ctx.identity.publicKey)
      const first = []
      for await (const { value } of base.view.createReadStream({ gt: 'member/', lt: 'member/~' })) {
        people++
        if (sheet && value.identity === sheet.owner) owner = value
        else if (first.length < FIRST_PEOPLE) first.push(value)
        if (value.identity === me) myRole = value.role
      }
      const brief = (v) => ({ identity: v.identity, name: shownText(v.name, NAME_MAX), avatarHash: v.avatarHash || null })
      const members = (owner ? [owner, ...first] : first).slice(0, FIRST_PEOPLE).map(brief)
      if (!owner) return { people, myRole, members }
      return { people, myRole, members, owner: { ...brief(owner), isMe: owner.identity === me } }
    } catch { return {} }
  }

  async function myRole (ctx, sheetId) {
    const me = await viewGet(ctx, sheetId, 'member/' + hex(ctx.identity.publicKey))
    return me ? me.role : null
  }

  // A file that moved (or that removed this person) is read-only here.
  async function frozenInfo (ctx, sheetId) {
    const rec = (await ctx.localDb.get('moves:' + sheetId))?.value
    if (rec) return rec.removed ? { removed: true } : { movedTo: rec.to, tidied: rec.reason === 'compact' }
    const moved = await viewGet(ctx, sheetId, 'moved')
    return moved ? { moving: true, tidied: moved.reason === 'compact' } : null
  }

  async function isFrozen (ctx, sheetId) {
    return !!(await frozenInfo(ctx, sheetId))
  }

  async function requireOwner (ctx, sheetId) {
    if ((await myRole(ctx, sheetId)) !== 'owner') throw new Error('Only the owner can do that')
  }

  async function requireEdit (ctx, sheetId) {
    if (await isFrozen(ctx, sheetId)) throw new Error('This is an old copy of the file. It can no longer be changed.')
    const role = await myRole(ctx, sheetId)
    if (role !== 'owner' && role !== 'editor') throw new Error('You can view this file but not edit it')
    const base = ctx.bases.get(sheetId)
    // Edit access is away for a few ms while Autobase sorts what came in,
    // mostly right after joining. Data that is missing can hold this up.
    if (!base.writable) {
      let timer = null
      await Promise.race([base.update().catch(() => {}), new Promise((resolve) => { timer = setTimeout(resolve, ACCESS_MS) })])
      clearTimeout(timer)
    }
    if (!base.writable) throw new Error('Still getting edit access to this file. Try again in a moment.')
  }

  // `whole`: a whole file's content, which may be bigger than one change.
  async function commit (ctx, sheetId, update, { whole = false } = {}) {
    if (!update) return { changed: false }
    let ops
    try {
      ops = whole ? fileOps(update) : yOps(update)
    } catch (err) {
      // Too big to share: the change is already in this device's copy, so
      // drop the copy; the next load rebuilds it from what was shared.
      sheets.forget(sheetId)
      throw err
    }
    sheets.noteLocal(sheetId, update)
    for (const op of ops) await ctx.append(sheetId, op)
    return { changed: true }
  }

  async function docFor (sheetId) {
    const e = await sheets.load(sheetId)
    return { e, doc: e.guarded.doc }
  }

  // The whole file, for an editor that keeps its own copy (documents and
  // slides). From here on the editor gets doc:updated events for it.
  // withState false: only the role and the rest, when it has the content.
  // `newer`: made by a newer build, so open it read-only rather than drop
  // content this editor does not know.
  async function replicaState (ctx, sheetId, { withState = true, newer = () => false } = {}) {
    const { e, doc } = await docFor(sheetId)
    e.docOpen = true
    const role = (await isFrozen(ctx, sheetId)) ? 'viewer' : await myRole(ctx, sheetId)
    const base = ctx.bases.get(sheetId)
    return {
      sheetId,
      state: withState ? b4a.toString(model.encodeState(doc), 'base64') : undefined,
      title: model.title(doc),
      // Just joined: the content has not arrived yet.
      loading: !doc.getMap('meta').has('kind'),
      newer: newer(doc),
      version: doc.getMap('meta').get('version') || 1, // the schema version
      myRole: role,
      frozen: await frozenInfo(ctx, sheetId),
      writable: !!(base && base.writable)
    }
  }

  // An edit from such an editor, as a Yjs update. It goes into the worklet's
  // copy the guarded way (so a bad one changes nothing) and then out to
  // everyone like any other edit.
  async function replicaUpdate (ctx, sheetId, update, kind, label) {
    await requireEdit(ctx, sheetId)
    const { e, doc } = await docFor(sheetId)
    if (model.kind(doc) !== kind) throw new Error('Not ' + label)
    if (typeof update !== 'string' || !update) throw new Error('Nothing to save')
    const bytes = b4a.from(update, 'base64')
    if (!e.guarded.apply(bytes, 'ui')) throw new Error('That edit could not be saved')
    return commit(ctx, sheetId, bytes)
  }

  return { profileName, viewGet, peopleOf, myRole, frozenInfo, isFrozen, requireOwner, requireEdit, commit, docFor, replicaState, replicaUpdate }
}

function createFileMethods (sheets, { getJoin, getMoves, getProfiles, getPictures = () => null, getRestoring = () => null, getTags = () => null }) {
  const { profileName, viewGet, peopleOf, requireOwner, requireEdit, commit, docFor } = createFileHelpers(sheets)
  // The kind each join's invite named, for a just-joined file whose content
  // has not arrived yet (it would otherwise show as a sheet).
  const joinKinds = new Map()

  const files = {
    list: async (args, ctx) => {
      const out = []
      const joining = new Map((getJoin() ? getJoin().pending() : []).map((p) => [p.sheetId, p]))
      for (const p of joining.values()) joinKinds.set(p.sheetId, p.kind)
      for await (const { value } of ctx.localDb.createReadStream({ gt: 'groups:joined:', lt: 'groups:joined:~' })) {
        if (!value || !value.groupId) continue
        // A file that moved to a fresh key is replaced by its new copy.
        const moved = (await ctx.localDb.get('moves:' + value.groupId))?.value
        if (moved && moved.to) continue
        // Prefer the live title: the stored name is what it was called at join.
        const e = sheets.peek(value.groupId)
        // Not loaded yet: load it in the background, so its title (and any
        // later change) reaches the list live through sheet:changed.
        if (!e && !(moved && moved.removed) && !(getMoves() && getMoves().busy())) sheets.load(value.groupId).then(() => sheets.changed(value.groupId)).catch(() => {})
        // A file back from the phrase (restoring.js): whether this device is
        // let in yet, and its kind from the keyring until its content arrives.
        const { kindHint, ...recovery } = (getRestoring() && await getRestoring().fileState(value.groupId).catch(() => null)) || {}
        out.push({ sheetId: value.groupId, title: (e && model.title(e.guarded.doc)) || shownText(value.name), kind: (e && shownText(e.guarded.doc.getMap('meta').get('kind'))) || joinKinds.get(value.groupId) || kindHint || 'sheet', template: (e && model.isTemplate(e.guarded.doc)) || undefined, joining: joining.has(value.groupId) || undefined, removed: (moved && moved.removed) || undefined, ...(await peopleOf(ctx, value.groupId)), ...recovery })
        joining.delete(value.groupId)
      }
      // Joins that have not been welcomed yet have no base.
      for (const p of joining.values()) out.push({ sheetId: p.sheetId, title: '', kind: p.kind, joining: true, waiting: true, role: p.role, reason: p.reason, startedAt: p.startedAt })
      return out
    },

    // Where a file that may have moved to fresh keys is now, through every
    // move this device knows of: the id to look for in file:list, or null
    // when it moved away from this person (proposals/2026-10-22-links-to-files.md).
    follow: async ({ sheetId } = {}, ctx) => {
      let id = String(sheetId || '')
      for (let i = 0; i < 32; i++) {
        const rec = (await ctx.localDb.get('moves:' + id))?.value
        if (!rec) break
        if (!rec.to) return { sheetId: null }
        id = rec.to
      }
      return { sheetId: id }
    },

    // The title lives in the document's meta map, so it needs no tab. The
    // update has the 'local' origin, so it can be undone like any edit.
    setTitle: async ({ sheetId, title }, ctx) => {
      await requireEdit(ctx, sheetId)
      const { doc } = await docFor(sheetId)
      return commit(ctx, sheetId, model.setTitle(doc, String(title)))
    },

    // Templates (proposals/2026-10-18-templates.md). The mark is in the file,
    // so everyone in it sees it; viewers cannot change it.
    // Tags shared with everyone in the file
    // (proposals/2026-10-29-shared-tags.md). `on` true: your tags on the
    // file become its shared tags, and keep following them (localDb
    // `shareTags:<sheetId>`); false: none. Without `on`, the state:
    // { tags, sharing } (sharing: this device keeps them up to date).
    shareTags: async ({ sheetId, on } = {}, ctx) => {
      const { doc } = await docFor(sheetId)
      const key = 'shareTags:' + sheetId
      if (on !== undefined) {
        await requireEdit(ctx, sheetId)
        const tags = getTags()
        const list = on && tags ? cleanShared(await tags.onFile(sheetId)) : []
        await commit(ctx, sheetId, model.setSharedTags(doc, list))
        if (on && list.length) await ctx.localDb.put(key, { on: true })
        else await ctx.localDb.del(key)
        sheets.changed(sheetId)
      }
      return { tags: cleanShared(model.sharedTags(doc)), sharing: !!(await ctx.localDb.get(key))?.value }
    },

    setTemplate: async ({ sheetId, template }, ctx) => {
      await requireEdit(ctx, sheetId)
      const { doc } = await docFor(sheetId)
      if (template && mediaModel.isMedia(doc)) throw new Error('A PDF or picture cannot be a template')
      const r = await commit(ctx, sheetId, model.setTemplate(doc, !!template))
      sheets.changed(sheetId)
      return r
    },

    // A new file of this person's own from a template: its content as one
    // update, without the mark or comments, pictures copied under the new
    // file's key. Anyone in the template can do it, viewers too.
    fromTemplate: async ({ sheetId }, ctx) => {
      const { doc } = await docFor(sheetId)
      if (!model.isTemplate(doc)) throw new Error('This file is not a template')
      const title = model.title(doc)
      const pictures = hasPictures(doc) ? getPictures() : null
      if (pictures) {
        const missing = await pictures.ensureAll(sheetId, doc)
        if (missing.length) throw new Error(missingLabel(missing, 'template') + ' not on this device yet. Try again once ' + (missing.length === 1 ? 'it has' : 'they have') + ' arrived.')
      }
      const { groupId } = await ctx.createGroup({ name: title, derivedWriter: true })
      const base = ctx.bases.get(groupId)
      const e = sheets.entryFor(groupId)
      e.loading = Promise.resolve()
      let state = model.templateState(doc)
      if (pictures) {
        const scratch = model.createDoc()
        try {
          model.applyUpdate(scratch, state)
          if (await pictures.rehome(sheetId, groupId, scratch)) state = model.encodeState(scratch)
        } finally { scratch.destroy() }
      }
      for (const op of m.foundingOps({ sheetId: groupId, identity: ctx.identity, writerKey: hex(base.local.key), name: await profileName(ctx), linkedDevices: await ctx.engine.linkedDevices(), manifestVersion: ctx.store.manifestVersion })) {
        await ctx.append(groupId, op)
      }
      if (getJoin()) getJoin().addSheet(groupId)
      model.applyUpdate(e.guarded.doc, state)
      await commit(ctx, groupId, state, { whole: true })
      await sheets.attach(groupId)
      return { sheetId: groupId }
    },

    invite: async ({ sheetId, role = 'editor', hours = INVITE_HOURS }, ctx) => {
      await requireOwner(ctx, sheetId)
      const mine = (await ctx.localDb.get('groups:joined:' + sheetId)).value
      const expiresAt = Date.now() + Math.max(1, Math.min(24 * 7, Number(hours) || INVITE_HOURS)) * 3600 * 1000
      const { op, inviteId, seed } = m.inviteOp({ sheetId, owner: ctx.identity, role, expiresAt })
      await ctx.append(sheetId, op)
      const link = m.inviteLink({ sheetId, groupKey: mine.groupKey, inviteId, seed, owner: hex(ctx.identity.publicKey), role, kind: model.kind((await docFor(sheetId)).doc) })
      return { link, inviteId, role, expiresAt }
    },

    cancelInvite: async ({ sheetId, inviteId }, ctx) => {
      await requireOwner(ctx, sheetId)
      await ctx.append(sheetId, m.cancelOp({ sheetId, owner: ctx.identity, inviteId }))
      return { ok: true }
    },

    setRole: async ({ sheetId, identity, role }, ctx) => {
      await requireOwner(ctx, sheetId)
      const member = await viewGet(ctx, sheetId, 'member/' + identity)
      if (!member) throw new Error('Not a member of this file')
      if (member.role === 'owner') throw new Error('The owner role cannot change')
      if (member.role === role) return { changed: false }
      await ctx.append(sheetId, m.roleOp({ sheetId, owner: ctx.identity, identity, role, v: (member.v || 1) + 1 }))
      return { changed: true }
    },

    members: async ({ sheetId }, ctx) => {
      const base = ctx.bases.get(sheetId)
      if (!base) throw new Error(NOT_HERE)
      await base.ready()
      const me = hex(ctx.identity.publicKey)
      const members = []
      for await (const { value } of base.view.createReadStream({ gt: 'member/', lt: 'member/~' })) {
        members.push({ identity: value.identity, name: shownText(value.name, NAME_MAX), role: value.role, avatarHash: value.avatarHash || null, isMe: value.identity === me })
      }
      const order = { owner: 0, editor: 1, viewer: 2 }
      members.sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name))
      const invites = []
      for await (const { value } of base.view.createReadStream({ gt: 'invite/', lt: 'invite/~' })) {
        const used = await base.view.get('invite-used/' + value.inviteId)
        if (used) continue
        const expiresAt = m.inviteEnds(value)
        invites.push({ inviteId: value.inviteId, role: value.role, expiresAt, expired: Date.now() > expiresAt })
      }
      return { members, invites, myRole: (members.find((x) => x.isMe) || {}).role || null }
    },

    // Remove someone: the file moves to fresh keys without them.
    removeMember: async ({ sheetId, identity }) => getMoves().removeMember(sheetId, identity),

    // Tidy up (proposals/2026-10-05-shared-compaction.md): the same move,
    // keeping everyone. history says how long the history is and whether
    // the owner can tidy it now.
    compact: async ({ sheetId }) => getMoves().compact(sheetId),
    history: async ({ sheetId }) => {
      const base = sheets.getBase(sheetId)
      if (!base) throw new Error(NOT_HERE)
      return { updates: base.view.core.length, openInvites: await getMoves().openInvites(sheetId) }
    },

    join: async ({ link }, ctx) => {
      if (!getJoin()) throw new Error('Not ready yet')
      return getJoin().start(link, { name: await profileName(ctx) })
    },

    // One member's picture, { data, mime, hash } or null.
    avatar: async ({ sheetId, identity }) => getProfiles().avatarOf(sheetId, identity)
  }

  const methods = {
    'app:me': async (args, ctx) => {
      // One reminder to write down the recovery phrase, once there is a file
      // worth recovering (proposals/2026-10-03-device-linking.md).
      let hasSheet = false
      for await (const row of ctx.localDb.createReadStream({ gt: 'groups:joined:', lt: 'groups:joined:~', limit: 1 })) hasSheet = !!row
      const nudged = !!(await ctx.localDb.get('phraseNudged'))
      const p = await getProfiles().local()
      return { identity: hex(ctx.identity.publicKey), name: p.name, avatar: p.avatar, phraseNudge: hasSheet && !nudged }
    },
    'app:phraseNudged': async (args, ctx) => { await ctx.localDb.put('phraseNudged', { at: Date.now() }); return { ok: true } },

    // The first-run welcome and tour, once per device. A device that already
    // has a file or a name was in use before the tour existed, so it counts
    // as done.
    // Whether this device has been through onboarding. A device that had a
    // file or a name before onboarding existed counts as done. Once
    // onboarding has been shown, only finishing or skipping it counts, so
    // setting a name and quitting halfway brings the tour back.
    'app:onboarding': async (args, ctx) => {
      if (await ctx.localDb.get('onboarded')) return { done: true }
      if (await ctx.localDb.get('onboardingStarted')) return { done: false }
      for await (const row of ctx.localDb.createReadStream({ gt: 'groups:joined:', lt: 'groups:joined:~', limit: 1 })) if (row) return { done: true }
      const p = await getProfiles().local()
      if (p && p.name) return { done: true }
      await ctx.localDb.put('onboardingStarted', { at: Date.now() })
      return { done: false }
    },
    'app:onboarded': async (args, ctx) => { await ctx.localDb.put('onboarded', { at: Date.now() }); return { ok: true } },
    // The What's new pop-up (src/ui/WhatsNew.jsx): the last version whose
    // notes this device saw. Not synced.
    'app:whatsNewSeen': async (args, ctx) => ({ seen: (await ctx.localDb.get('whatsNewSeen'))?.value?.version || null }),
    'app:setWhatsNewSeen': async ({ version } = {}, ctx) => {
      if (!/^\d+\.\d+\.\d+$/.test(String(version))) throw new Error('Not a version')
      await ctx.localDb.put('whatsNewSeen', { version, at: Date.now() })
      return { ok: true }
    },
    // A note after a restore from the recovery phrase: the identity is back
    // but the files are not. Set before the restart, cleared when dismissed.
    'app:welcomeBack': async (args, ctx) => ({ show: !!(await ctx.localDb.get('welcomeBack')) }),
    'app:setWelcomeBack': async ({ show } = {}, ctx) => {
      if (show) await ctx.localDb.put('welcomeBack', { at: Date.now() })
      else await ctx.localDb.del('welcomeBack')
      return { show: !!show }
    },
    // A note shown after another linked device removed this one
    // (proposals/2026-12-03-remove-linked-device.md).
    'app:unlinkedNotice': async (args, ctx) => ({ show: !!(await ctx.localDb.get('unlinkedNotice')) }),
    'app:setUnlinkedNotice': async ({ show } = {}, ctx) => {
      if (show) await ctx.localDb.put('unlinkedNotice', { at: Date.now() })
      else await ctx.localDb.del('unlinkedNotice')
      return { show: !!show }
    },

    // A nudge to donate, once, two weeks after first use (as in the other
    // PeerLoom apps). The UI never shows it on iOS before the first release.
    'donation:status': async (args, ctx) => {
      let row = (await ctx.localDb.get('donateReminder'))?.value
      if (!row) { row = { firstUseAt: Date.now(), shown: false }; await ctx.localDb.put('donateReminder', row) }
      return { due: !row.shown && Date.now() - row.firstUseAt >= DONATE_AFTER_MS }
    },
    'donation:dismiss': async (args, ctx) => {
      const row = (await ctx.localDb.get('donateReminder'))?.value || { firstUseAt: Date.now() }
      await ctx.localDb.put('donateReminder', { ...row, shown: true })
      return { ok: true }
    },

    // Saves the name or picture locally and updates it in every file
    // (proposals/2026-10-04-profiles-with-avatars.md).
    'app:setName': async ({ name }) => {
      await getProfiles().setName(name)
      return { ok: true }
    },
    'app:setAvatar': async ({ data, mime }) => {
      await getProfiles().setAvatar({ data: data || '', mime })
      return { ok: true }
    }
  }
  for (const [name, fn] of Object.entries(files)) {
    methods['file:' + name] = fn
    methods['sheet:' + name] = fn
  }
  return methods
}

module.exports = { createFileMethods, createFileHelpers }
