// Desktop: the file PearOffice could not finish working on (desktop/engine.js).
// It stays closed until the person opens it again.

import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export function StuckFile ({ title, onClose, onOpen }) {
  const box = useRef(null)
  useEffect(() => {
    const before = document.activeElement
    box.current.focus()
    return () => { if (before && before.isConnected) before.focus() }
  }, [])
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    if (e.key !== 'Tab') return
    const buttons = [...box.current.querySelectorAll('button')]
    e.preventDefault()
    buttons[(buttons.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus()
  }
  const text = `PearOffice could not finish opening "${title}".`
  return createPortal(
    <div className='panel-backdrop link-modal-backdrop'>
      <div className='seeder-modal link-modal stuck-file' role='alertdialog' aria-modal='true' aria-label={text} tabIndex={-1} ref={box} onKeyDown={onKeyDown}>
        <h3>{text}</h3>
        <p className='muted'>It took too long. The file is still on this computer, and your other files work as before.</p>
        <div className='actions pair'>
          <button type='button' className='close' onClick={onClose}>Close</button>
          <button type='button' className='primary' onClick={onOpen}>Open again</button>
        </div>
      </div>
    </div>,
    document.body
  )
}
