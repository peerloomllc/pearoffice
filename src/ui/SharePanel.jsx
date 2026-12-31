import React, { useCallback, useEffect, useState } from 'react'
import { Copy, Eye, PaperPlaneTilt, PencilSimple, X } from '@phosphor-icons/react'
import { call, on } from './bridge.js'
import { QrCode } from './Qr.jsx'
import { MemberAvatar } from './Avatar.jsx'
import { TagPill, tagsOf, useTags } from './Tags.jsx'
import { guarded } from './ErrorBoundary.jsx'
import { shownText } from '../shared/text.js'
import { isMobile } from './save.js'
import { Backdrop, Popup } from './windows.jsx'

const ROLE_LABEL = { owner: 'Owner', editor: 'Can edit', viewer: 'Can view' }

function hoursLeft (expiresAt) {
  const h = Math.round((expiresAt - Date.now()) / 3600000)
  return h <= 0 ? 'less than an hour left' : h === 1 ? '1 hour left' : h + ' hours left'
}

// What a removal had to go ahead without (src/worklet/pictures.js).
function leftOutText (name, noun, leftOut) {
  const n = leftOut.length
  const fontCount = leftOut.filter((x) => x.font).length
  const things = noun === 'PDF' && !fontCount ? ['PDF', 'PDFs'] : !fontCount ? ['picture', 'pictures'] : fontCount === n ? ['font', 'fonts'] : ['picture or font', 'pictures and fonts']
  const names = [...new Set(leftOut.map((x) => shownText(x.alt, 60)).filter(Boolean))]
  const more = names.length - 5
  return name + ' was removed. ' + n + ' ' + things[n === 1 ? 0 : 1] + ' had not arrived and ' + (n === 1 ? 'is' : 'are') + ' missing from the file' +
    (names.length ? ': ' + names.slice(0, 5).join(', ') + (more > 0 ? ' and ' + more + ' more' : '') : '') + '.'
}

// What Send puts around the link: the person may not have PearOffice yet, and
// most chats do not let them tap a pearoffice:// link. Join with a link takes
// the whole message (src/shared/invite.js).
const inviteText = (link) => 'I shared a file with you in PearOffice. Get the app at https://peerloomllc.com/pearoffice, choose Join with a link and paste this message: ' + link

// onTidy: open Tidy up, or null for a kind of file without earlier versions.
export const SharePanel = guarded(function SharePanel ({ sheetId, noun = 'file', onTidy, onClose, onError }) {
  const [data, setData] = useState(null)
  const [link, setLink] = useState(null) // { link, role }
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState(null) // the member to remove
  const [removing, setRemoving] = useState(false)

  const load = useCallback(async () => {
    try { setData(await call('sheet:members', { sheetId })) } catch (err) { onError(err.message) }
  }, [sheetId, onError])

  useEffect(() => { load() }, [load])
  useEffect(() => on('sheet:members', (d) => { if (d.sheetId === sheetId) load() }), [sheetId, load])

  async function invite (role) {
    try {
      const r = await call('sheet:invite', { sheetId, role })
      setLink(r)
      setCopied(false)
      load()
    } catch (err) { onError(err.message) }
  }

  async function copy () {
    try {
      await navigator.clipboard.writeText(link.link)
      setCopied(true)
    } catch {
      const el = document.querySelector('.invite-link input')
      if (el) { el.select(); document.execCommand('copy'); setCopied(true) }
    }
  }

  const isOwner = data && data.myRole === 'owner'
  const copyButton = <button className={isMobile() ? undefined : 'primary'} onClick={copy}><Copy size={16} /> {copied ? 'Copied' : 'Copy'}</button>

  async function remove ({ identity, name }) {
    setRemoving(true)
    try {
      const { leftOut } = await call('sheet:removeMember', { sheetId, identity })
      onClose()
      if (leftOut.length) onError(leftOutText(name || 'Unnamed', noun, leftOut), leftOut.every((x) => x.font) ? 'Some fonts are missing' : 'Some pictures are missing')
    } catch (err) {
      onError(err.message)
      setRemoving(false)
      setConfirming(null)
    }
  }

  return (
    <Backdrop onClose={onClose}>
      <section className='panel' role='dialog' aria-label={'Share this ' + noun}>
        <header>
          <h2>Share</h2>
          <button className='close' aria-label='Close' onClick={onClose}><X size={18} /></button>
        </header>

        {!data && <p className='muted'>Loading...</p>}

        {data && (
          <>
            {isOwner && (
              <div className='invite-actions'>
                <p>Invite someone. Each link works once and expires after 24 hours. They get in while PearOffice is open on one of your devices.</p>
                {onTidy && <p>They can also see earlier versions of this {noun}. To leave those out, <button className='link-button tidy-first' onClick={onTidy}>tidy it up</button> first.</p>}
                <div className='row'>
                  <button className='primary' onClick={() => invite('editor')}><PencilSimple size={16} /> Invite to edit</button>
                  <button onClick={() => invite('viewer')}><Eye size={16} /> Invite to view</button>
                </div>
                {link && (
                  <div className='invite-link'>
                    <label>Send this link to one person ({link.role === 'editor' ? 'can edit' : 'can view'}):</label>
                    <div className='row'>
                      <input readOnly value={link.link} onFocus={(e) => e.target.select()} aria-label='Invite link' />
                      {!isMobile() && copyButton}
                    </div>
                    {isMobile() && (
                      <div className='row'>
                        {copyButton}
                        <button className='primary' onClick={() => call('app:share', { text: inviteText(link.link) }).catch(() => {})}><PaperPlaneTilt size={16} /> Send</button>
                      </div>
                    )}
                    <div className='pairing'>
                      <QrCode value={link.link} label='Invite QR code' />
                      <p className='muted small'>Or scan this with PearOffice on their phone.</p>
                    </div>
                  </div>
                )}
              </div>
            )}
            {!isOwner && <p className='muted'>Only the owner can invite people or change roles.</p>}

            {(data.myRole === 'owner' || data.myRole === 'editor') && <ShareTags sheetId={sheetId} noun={noun} onError={onError} />}

            <h3>People</h3>
            <ul className='people'>
              {data.members.map((p) => (
                <li key={p.identity}>
                  <span className='who'><MemberAvatar sheetId={sheetId} member={p} size={28} />{p.name || 'Unnamed'}{p.isMe ? ' (you)' : ''}</span>
                  {isOwner && p.role !== 'owner'
                    ? (
                      <span className='member-actions'>
                      <select
                        aria-label={'Role for ' + (p.name || 'this person')}
                        value={p.role}
                        onChange={async (e) => {
                          try { await call('sheet:setRole', { sheetId, identity: p.identity, role: e.target.value }) } catch (err) { onError(err.message) }
                        }}
                      >
                        <option value='editor'>Can edit</option>
                        <option value='viewer'>Can view</option>
                      </select>
                      <button className='link-button' onClick={() => setConfirming(p)}>Remove</button>
                      </span>
                      )
                    : <span className='role'>{ROLE_LABEL[p.role]}</span>}
                </li>
              ))}
            </ul>

            {isOwner && data.invites.length > 0 && (
              <>
                <h3>Open invites</h3>
                <ul className='people'>
                  {data.invites.map((i) => (
                    <li key={i.inviteId}>
                      <span className='who'>{i.role === 'editor' ? 'Can edit' : 'Can view'} <span className='muted'>{i.expired ? 'expired' : hoursLeft(i.expiresAt)}</span></span>
                      <button
                        className='link-button'
                        onClick={async () => { try { await call('sheet:cancelInvite', { sheetId, inviteId: i.inviteId }) } catch (err) { onError(err.message) } }}
                      >
                        Cancel
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <Backups sheetId={sheetId} noun={noun} members={data.members} onError={onError} />

            {confirming && (
              <Popup title={'Remove ' + (confirming.name || 'Unnamed') + '?'} confirm={removing ? 'Removing...' : 'Remove'} danger disabled={removing} onConfirm={() => remove(confirming)} onClose={() => { if (!removing) setConfirming(null) }}>
                <p>They keep what they already have and see nothing new. Anyone else typing in the {noun} at that moment may lose their last change.</p>
              </Popup>
            )}
          </>
        )}
      </section>
    </Backdrop>
  )
})

// The seeders this sheet backs up to (proposals/2026-10-04-stop-backing-up.md).
// Send my tags with this file (proposals/2026-10-29-shared-tags.md): your
// tags on it go to everyone in it, who get them as their own.
function ShareTags ({ sheetId, noun, onError }) {
  const tags = useTags()
  const mine = tagsOf(tags, sheetId)
  const [state, setState] = useState(null) // { tags, sharing }
  const load = useCallback(() => call('file:shareTags', { sheetId }).then(setState).catch(() => {}), [sheetId])
  useEffect(() => { load() }, [load, mine.map((t) => t.name).join()]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!state || (!mine.length && !state.tags.length)) return null
  const flip = async (on) => {
    try { setState(await call('file:shareTags', { sheetId, on })) } catch (err) { onError(err.message) }
  }
  const shown = state.sharing || !state.tags.length ? mine : state.tags
  return (
    <>
      <h3>Tags</h3>
      <label className='check share-tags'>
        <input type='checkbox' checked={state.sharing || state.tags.length > 0} disabled={!mine.length && !state.tags.length} onChange={(e) => flip(e.target.checked)} />
        <span>Send my tags with this {noun}<br /><span className='small muted'>Everyone in it gets them as their own tags.</span></span>
      </label>
      <p className='card-tags share-tag-pills'>{shown.map((t) => <TagPill key={t.name} tag={{ ...t, id: t.name }} />)}</p>
    </>
  )
}

function Backups ({ sheetId, noun, members, onError }) {
  const [info, setInfo] = useState(null)
  const [busy, setBusy] = useState(null) // seeder key being changed

  const load = useCallback(async () => {
    try { setInfo(await call('seeder:sheet', { sheetId })) } catch (err) { onError(err.message) }
  }, [sheetId, onError])
  useEffect(() => { load() }, [load])
  // Seeder listings are membership ops: follow them live.
  useEffect(() => on('sheet:members', (d) => { if (d.sheetId === sheetId) load() }), [sheetId, load])

  async function change (method, seederKey) {
    setBusy(seederKey)
    try { await call(method, { sheetId, seederKey }); await load() } catch (err) { onError(err.message) }
    setBusy(null)
  }

  if (!info || (!info.listed.length && !info.available.length)) return null
  const nameOf = (identity) => {
    const p = members.find((x) => x.identity === identity)
    return p ? (p.isMe ? 'you' : p.name || 'someone') : 'someone'
  }
  // The name you gave it on this device, else whose it is.
  const seederName = (s) => {
    if (s.mine) return info.names[s.seederKey]
    const who = nameOf(s.addedBy)
    return who === 'you' ? 'Your seeder' : (who === 'someone' ? 'Someone' : who) + "'s seeder"
  }
  return (
    <>
      <h3>Backed up to</h3>
      {!info.listed.length && <p className='muted'>No seeder.</p>}
      <ul className='people backups'>
        {info.listed.map((s) => (
          <li key={s.seederKey}>
            <span className='who'>{seederName(s)} {(s.mine || nameOf(s.addedBy) === 'you') && <span className='muted'>{s.mine ? 'added by ' + nameOf(s.addedBy) : 'paired on another device'}</span>}</span>
            {s.canStop && <button className='link-button' disabled={busy === s.seederKey} onClick={() => change('seeder:removeFromSheet', s.seederKey)}>{busy === s.seederKey ? 'Stopping...' : 'Stop'}</button>}
          </li>
        ))}
        {info.available.map((k) => (
          <li key={k}>
            <span className='who'>{info.names[k]} <span className='muted'>your seeder, not used here</span></span>
            <button className='link-button' disabled={busy === k} onClick={() => change('seeder:addToSheet', k)}>{busy === k ? 'Adding...' : 'Back up here'}</button>
          </li>
        ))}
      </ul>
      {info.listed.some((s) => s.canStop) && <p className='muted small'>Stopping a seeder deletes its copy of this {noun} after 7 days.</p>}
    </>
  )
}
