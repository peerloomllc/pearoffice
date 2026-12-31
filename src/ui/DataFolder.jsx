import React, { useEffect, useState } from 'react'
import { call } from './bridge.js'
import { ErrorPopup } from './windows.jsx'

// Settings > This computer > Data folder (Windows, installed copies;
// proposals/2026-12-01-data-folder.md). Shows where PearOffice keeps its
// data and moves it to a folder you pick, on a restart.
function mb (bytes) {
  return bytes < 1048576 ? 'under 1 MB' : Math.round(bytes / 1048576) + ' MB'
}

export function DataFolder ({ onError }) {
  const [info, setInfo] = useState(null)
  const [picked, setPicked] = useState(null) // { path, size } or { toDefault: true, path, size }
  const [problem, setProblem] = useState(null)
  const [moving, setMoving] = useState(false)

  useEffect(() => { call('app:dataFolder').then(setInfo).catch(() => {}) }, [])
  if (!info || !info.available) return null

  const pick = async () => {
    setProblem(null)
    try {
      const r = await call('app:dataFolderPick')
      if (r.error) setProblem(r.error)
      else if (!r.canceled) setPicked(r)
    } catch (err) { onError && onError(err.message) }
  }
  const move = async () => {
    setMoving(true)
    try {
      const r = await call('app:dataFolderMove', picked.toDefault ? { toDefault: true } : { path: picked.path })
      if (r.error) { setProblem(r.error); setMoving(false) }
    } catch (err) { setMoving(false); onError && onError(err.message) }
  }

  return (
    <div className='data-folder'>
      <h4>Data folder</h4>
      <p className='small'><span className='muted'>Your files, settings and cache are in</span><br /><span className='data-folder-path'>{info.path}</span></p>
      {info.moveError && <p className='small error'>The last move did not work, so nothing changed: {info.moveError}</p>}
      {info.moved && !info.moveError && <p className='small muted'>Moved here. The old folder was removed.</p>}
      <ErrorPopup text={problem} onClose={() => setProblem(null)} />
      {picked
        ? (
          <>
            <p className='small'>PearOffice will copy {mb(info.size)} to <span className='data-folder-path'>{picked.path}</span>, check it, remove the old folder and restart.</p>
            <div className='data-folder-actions'>
              <button onClick={() => setPicked(null)} disabled={moving}>Cancel</button>
              <button className='primary' onClick={move} disabled={moving}>{moving ? 'Restarting...' : 'Move and restart'}</button>
            </div>
          </>
          )
        : (
          <div className='data-folder-actions'>
            {!info.isDefault && <button onClick={() => setPicked({ toDefault: true, path: info.defaultPath })}>Use the default folder</button>}
            <button onClick={pick}>Change...</button>
          </div>
          )}
    </div>
  )
}
