// What's new: the notes of the releases since the last one this device saw,
// once after an update, and from About at any time
// (../../../proposals/2026-12-22-whats-new.md in the suite folder). The notes
// are whats-new.json, which the release script writes; whatsNew.js decides
// what to show.

import React, { useEffect, useState } from 'react'
import { X } from '@phosphor-icons/react'
import { call } from './bridge.js'
import { VERSION } from './About.jsx'
import { whatsNew, boldParts } from './whatsNew.js'
import ENTRIES from '../../whats-new.json'

// The sections to show after an update, or null. `used`: whether this device
// was in use before now, or null while that is not known.
export function useWhatsNew (used) {
  const [sections, setSections] = useState(null)
  useEffect(() => {
    if (used === null || !VERSION) return
    call('app:whatsNewSeen').then(({ seen }) => {
      const r = whatsNew(ENTRIES, { version: VERSION, seen, used })
      if (r.sections) setSections(r.sections)
      else if (r.seen && r.seen !== seen) call('app:setWhatsNewSeen', { version: r.seen }).catch(() => {})
    }).catch(() => {})
  }, [used])
  return [sections, () => setSections(null)]
}

function Sections ({ sections }) {
  return sections.map((s) => (
    <React.Fragment key={s.title}>
      <h3>{s.title}</h3>
      <ul>{s.items.map((item, i) => <li key={i}>{boldParts(item).map((p, j) => (p.bold ? <strong key={j}>{p.text}</strong> : p.text))}</li>)}</ul>
    </React.Fragment>
  ))
}

function Window ({ onClose, children }) {
  return (
    <div className='panel-backdrop' onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className='panel whats-new' role='dialog' aria-label="What's new in PearOffice" onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
        <header>
          <h2>What's new in PearOffice</h2>
          <button className='close' aria-label='Close' onClick={onClose}><X size={18} /></button>
        </header>
        <div className='whats-new-list'>{children}</div>
        <button className='primary wide' autoFocus onClick={onClose}>OK</button>
      </section>
    </div>
  )
}

// After an update. Counts as seen once it is on screen.
export function WhatsNew ({ sections, onClose }) {
  useEffect(() => { call('app:setWhatsNewSeen', { version: VERSION }).catch(() => {}) }, [])
  return <Window onClose={onClose}><Sections sections={sections} /></Window>
}

// From About: every version the app has notes for.
export function AllNotes ({ onClose }) {
  return (
    <Window onClose={onClose}>
      {ENTRIES.map((e) => <div key={e.version} className='whats-new-version'><h4>{e.version}</h4><Sections sections={e.sections} /></div>)}
    </Window>
  )
}
