import React, { useEffect, useState } from 'react'
import { call } from './bridge.js'
import { guarded } from './ErrorBoundary.jsx'
import { Popup } from './windows.jsx'

// Confirmations for the two kinds of deleting
// (proposals/2026-10-04-deleting-sheets.md).
export const DeletePanel = guarded(function DeletePanel ({ sheetId, title, kind, noun = 'file', onDone, onClose, onSaveCopy, onError }) {
  const [busy, setBusy] = useState(false)
  const everyone = kind === 'everyone'
  // Who else has the file (file:copies); null when that is not known, as for
  // a file still joining.
  const [copies, setCopies] = useState(undefined)
  useEffect(() => {
    if (!everyone) call('file:copies', { sheetId }).then(setCopies).catch(() => setCopies(null))
  }, [sheetId, everyone])
  const checking = !everyone && copies === undefined
  const alone = !!copies && copies.people === 0
  const devices = (copies && copies.devices) || []
  const onlyCopy = alone && !devices.length

  async function go () {
    setBusy(true)
    try {
      await call(everyone ? 'sheet:deleteForEveryone' : 'sheet:removeLocal', { sheetId })
      onDone()
    } catch (err) {
      onError(err.message)
      setBusy(false)
    }
  }

  return (
    <Popup
      title={everyone ? 'Delete for everyone?' : 'Remove from this device?'}
      confirm={busy ? 'Working...' : everyone ? 'Delete' : 'Remove'}
      danger={everyone || alone || !!(copies && copies.owner)}
      disabled={busy || checking}
      onConfirm={go}
      onClose={onClose}
    >
      {everyone
        ? (
          <>
            <p><strong>{title || 'This ' + noun}</strong> will be deleted from every device in it, and from the seeder a week from now. This cannot be undone.</p>
            <p className='muted small'>Deletion relies on the other devices taking part: someone running a modified app could keep their copy. People who stay offline for more than a week keep a frozen copy that cannot sync.</p>
          </>
          )
        : checking
          ? <p className='muted'>Checking who else has it...</p>
          : onlyCopy
            ? (
              <>
                <p><strong>{title || 'This ' + noun}</strong>: this is the only copy. It will be gone for good.{copies.seeder && " Your seeder's copy is encrypted and cannot bring it back."}</p>
                {onSaveCopy && <button className='wide save-copy' onClick={onSaveCopy}>Save a copy first</button>}
              </>
              )
            : (
              <p>
                <strong>{title || 'This ' + noun}</strong> will be removed from this device and its storage freed.
                {!alone && ' Everyone else keeps their copy' + (!copies || !copies.owner ? ', and you stay a member: the owner can invite you back.' : devices.length ? '.' : ', but nobody can invite you back.')}
                {devices.length > 0 && ' Your other devices (' + devices.join(', ') + ') have it too, unless you removed it there.'}
              </p>
              )}
    </Popup>
  )
})
