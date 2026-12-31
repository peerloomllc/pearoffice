// Desktop: the file PearOffice could not finish working on (desktop/engine.js).
// It stays closed until the person opens it again.

import React from 'react'
import { Popup } from './windows.jsx'

export function StuckFile ({ title, onClose, onOpen }) {
  return (
    <Popup title={`PearOffice could not finish opening "${title}".`} className='stuck-file' cancel='Close' confirm='Open again' onConfirm={onOpen} onClose={onClose}>
      <p>It took too long. The file is still on this computer, and your other files work as before.</p>
    </Popup>
  )
}
