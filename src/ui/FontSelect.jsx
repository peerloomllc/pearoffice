// The font menu in every editor's toolbar, and the panel that adds and removes
// a person's own fonts (proposals/2026-12-22-custom-fonts.md).

import React, { useEffect, useRef, useState } from 'react'
import { X, Plus } from '@phosphor-icons/react'
import { call } from './bridge.js'
import { isMobile } from './save.js'
import { fromB64, toB64 } from './doc/pictures.js'
import { MAX_FONT_BYTES, familiesOf, familyIdOf, fontValue, cssFamily } from '../shared/fonts.js'

const MANAGE = 'manage'
const USE = 'use:'
const MINE = 'pearoffice:myFonts' // this device's list changed
export const FONT_PANEL = 'pearoffice:fontPanel'

// The families kept on this device: [{ familyId, family }].
function useMyFonts () {
  const [mine, setMine] = useState([])
  useEffect(() => {
    let gone = false
    const read = () => call('font:mine').then((r) => { if (!gone) setMine(r.fonts) }, () => {})
    read()
    window.addEventListener(MINE, read)
    return () => { gone = true; window.removeEventListener(MINE, read) }
  }, [])
  return mine
}
const mineChanged = () => window.dispatchEvent(new window.CustomEvent(MINE))

// builtin: [[value, label]]. onPick gets the value text or a cell is to carry.
export function FontSelect ({ builtin, value, fonts, sheetId, onPick, onError, disabled, className }) {
  const mine = useMyFonts()
  const here = familiesOf(fonts)
  const others = mine.filter((m) => !here.some((f) => f.value === fontValue(m.familyId)))
  const missing = familyIdOf(value) && !here.some((f) => f.value === value)
  async function pick (v) {
    if (v === MANAGE) { window.dispatchEvent(new window.CustomEvent(FONT_PANEL, { detail: { sheetId } })); return }
    if (!v.startsWith(USE)) { onPick(v); return }
    try { onPick((await call('font:use', { sheetId, familyId: v.slice(USE.length) })).value) } catch (err) { onError(err.message) }
  }
  return (
    <select aria-label='Font' title='Font' className={className} disabled={disabled} value={value} onChange={(e) => pick(e.target.value)}>
      {builtin.map(([v, label]) => <option key={label} value={v}>{label}</option>)}
      {missing && <option value={value}>Missing font</option>}
      {here.length > 0 && <optgroup label='In this file'>{here.map((f) => <option key={f.value} value={f.value}>{f.family}</option>)}</optgroup>}
      {others.length > 0 && <optgroup label='Your fonts'>{others.map((f) => <option key={f.familyId} value={USE + f.familyId}>{f.family}</option>)}</optgroup>}
      <option value={MANAGE}>Add or remove fonts...</option>
    </select>
  )
}

// Opened by the menu's last line, through a window event so that it outlives
// the toolbar it came from (a slide's text tools go when the box is left).
export function FontPanel ({ sheetId, fonts }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = (e) => { if (e.detail && e.detail.sheetId === sheetId) setOpen(true) }
    window.addEventListener(FONT_PANEL, show)
    return () => window.removeEventListener(FONT_PANEL, show)
  }, [sheetId])
  return open ? <Panel sheetId={sheetId} fonts={fonts} onClose={() => setOpen(false)} /> : null
}

function Panel ({ sheetId, fonts, onClose }) {
  const mine = useMyFonts()
  const here = familiesOf(fonts)
  const others = mine.filter((m) => !here.some((f) => f.value === fontValue(m.familyId)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const fileRef = useRef(null)

  async function run (fn) {
    setBusy(true)
    setError(null)
    try { await fn() } catch (err) { setError(err.message) }
    setBusy(false)
    mineChanged()
  }
  const add = (files) => run(async () => {
    for (const file of files) {
      if (file.size > MAX_FONT_BYTES) throw new Error('This font is too big to add. The limit is 5 MB.')
      await call('font:add', { sheetId, bytes: toB64(new Uint8Array(await file.arrayBuffer())) })
    }
  })
  async function choose () {
    if (!isMobile()) { fileRef.current.click(); return }
    try {
      const picked = await call('app:pickFile', { fonts: true })
      if (picked && !picked.canceled) await add([new window.Blob([fromB64(picked.base64)])])
    } catch (err) { setError(err.message) }
  }

  return (
    <div className='panel-backdrop' onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className='panel font-panel' role='dialog' aria-label='Fonts'>
        <header>
          <h2>Fonts</h2>
          <button className='close' aria-label='Close' onClick={onClose}><X size={18} /></button>
        </header>
        <p>Add .ttf or .otf font files, up to 5 MB each. A font is stored in the file, so everyone in it sees it. For bold and italic, add those font files too.</p>
        {here.length > 0 && (
          <>
            <h3>In this file</h3>
            <ul className='people'>
              {here.map((f) => (
                <li key={f.value}>
                  <span className='font-name' style={{ fontFamily: cssFamily(f.value) + ", 'Manrope', sans-serif" }}>{f.family}</span>
                  <button disabled={busy} aria-label={'Remove ' + f.family + ' from this file'} onClick={() => run(() => call('font:remove', { sheetId, familyId: familyIdOf(f.value) }))}>Remove</button>
                </li>
              ))}
            </ul>
            <p className='small'>Text in a font you remove goes back to Sans for everyone.</p>
          </>
        )}
        {others.length > 0 && (
          <>
            <h3>Your fonts on this device</h3>
            <ul className='people'>
              {others.map((f) => (
                <li key={f.familyId}>
                  <span className='font-name'>{f.family}</span>
                  <button disabled={busy} aria-label={'Remove ' + f.family + ' from this device'} onClick={() => run(() => call('font:forget', { familyId: f.familyId }))}>Remove</button>
                </li>
              ))}
            </ul>
          </>
        )}
        {error && <p className='error' role='alert'>{error}</p>}
        <input ref={fileRef} type='file' accept='.ttf,.otf' multiple hidden className='font-input' onChange={(e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) add(files) }} />
        <button className='primary wide' disabled={busy} onClick={choose}><Plus size={16} /> {busy ? 'Working...' : 'Add a font'}</button>
      </section>
    </div>
  )
}
