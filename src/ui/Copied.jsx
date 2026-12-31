// Shown instead of the app when its data was copied from another phone or
// computer: the storage refuses such a copy, so two devices never write as
// one (DECISIONS.md 2026-12-29).
// Both buttons set the copy aside, never delete it, and open the welcome.

import React, { useEffect, useRef, useState } from 'react'
import { DeviceMobile, Laptop } from '@phosphor-icons/react'
import { call, on } from './bridge.js'
import { writePref } from './prefs.js'
import { ErrorPopup } from './windows.jsx'

// The welcome opens at this step once (Onboarding.jsx).
export const START_WITH = 'pearoffice:startWith'

const mobile = !!(window.pearoffice && window.pearoffice.platform === 'mobile')
const device = mobile ? 'phone' : 'computer'

// Draws the app, or this page once the shell says the data is a copy.
export function UnlessCopied ({ children }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => { call('app:copied').then((r) => setCopied(!!r.copied)).catch(() => {}) }, [])
  return copied ? <Copied /> : children
}

function Copied () {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState(null)
  const main = useRef(null)
  useEffect(() => { main.current.focus() }, [])
  useEffect(() => on('app:back', () => call('app:exit').catch(() => {})), [])

  // The page loads again once the new store is open.
  async function start (step) {
    setBusy(true)
    setProblem(null)
    writePref(START_WITH, step)
    try { await call('app:startOver') } catch (err) { setProblem(err.message); setBusy(false) }
  }

  const Icon = mobile ? DeviceMobile : Laptop
  return (
    <div className='ob-backdrop'>
      <section className='ob-card copied-data' role='dialog' aria-label={'Your PearOffice data was copied from another ' + device}>
        <div className='ob-body'>
          <span className='ob-icon' aria-hidden='true'><Icon size={40} weight='duotone' /></span>
          <h2 className='ob-title'>Your PearOffice data was copied from another {device}</h2>
          <p>To keep your files safe, this {device} needs to start on its own. If you still have the old {device}, open PearOffice there and link this {device}.</p>
          <p>Nothing is deleted: the copy stays on this {device}.</p>
          <ErrorPopup text={problem} onClose={() => setProblem(null)} />
          <div className='ob-actions'>
            <button ref={main} className='primary' disabled={busy} onClick={() => start('')}>Start on this {device}</button>
            <button disabled={busy} onClick={() => start('restore')}>Restore from my recovery phrase</button>
          </div>
        </div>
      </section>
    </div>
  )
}
