// Desktop: the sync engine stopped by itself (desktop/engine.js). The window
// is locked until it runs again, with the cursor left where it was, so
// nothing is typed that could not be saved.

import React, { useEffect, useRef, useState } from 'react'
import { CircleNotch } from '@phosphor-icons/react'
import * as Y from 'yjs'
import { call, on } from './bridge.js'
import { fromB64, toB64 } from './doc/pictures.js'

const desktop = !!(window.pearoffice && window.pearoffice.platform !== 'mobile')
const LOCKED = ['keydown', 'keypress', 'keyup', 'beforeinput', 'compositionstart', 'paste', 'cut', 'drop']

export function EngineStopped () {
  const [{ state, error }, setState] = useState({ state: 'running' })
  const box = useRef(null)
  useEffect(() => {
    if (!desktop) return
    call('app:engineState').then(setState).catch(() => {})
    return on('engine:state', setState)
  }, [])
  const down = state !== 'running'
  useEffect(() => {
    if (!down) return
    const block = (e) => {
      if (box.current && box.current.contains(e.target)) return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    for (const type of LOCKED) window.addEventListener(type, block, true)
    return () => { for (const type of LOCKED) window.removeEventListener(type, block, true) }
  }, [down])
  if (!down) return null
  return (
    <div className='engine-stopped' onMouseDown={(e) => e.preventDefault()}>
      <section ref={box} className='engine-stopped-card' role='alertdialog' aria-label='PearOffice is starting again'>
        {state === 'restarting'
          ? <><CircleNotch className='join-spinner' size={32} aria-hidden='true' /><p>PearOffice is starting again. One moment.</p></>
          : (
            <>
              <p>{error || 'PearOffice stopped several times in a row. Your files are still on this computer.'}</p>
              <button className='primary' onClick={() => call('app:restartEngine').catch(() => {})}>Restart</button>
            </>
            )}
      </section>
    </div>
  )
}

// How often the engine started again while this was on screen: an editor
// loads its file again and tells the new engine what it is showing.
export function useEngineRuns () {
  const [runs, setRuns] = useState(0)
  useEffect(() => on('engine:state', (s) => { if (s.state === 'running') setRuns((n) => n + 1) }), [])
  return runs
}

// A new file list, with the kinds already known: the engine lists a file it
// has not loaded yet as a sheet, which would swap an open document's editor.
export function keepKinds (before, list) {
  const known = new Map((before || []).map((f) => [f.sheetId, f.kind]))
  return list.map((f) => (f.kind === 'sheet' && known.has(f.sheetId) ? { ...f, kind: known.get(f.sheetId) } : f))
}

// What `ydoc` has that a copy with `state` does not, or null.
export function missingFrom (ydoc, state) {
  const there = new Y.Doc()
  Y.applyUpdate(there, state)
  let missing = null
  there.on('update', (update) => { missing = update })
  Y.applyUpdate(there, Y.encodeStateAsUpdate(ydoc, Y.encodeStateVector(there)))
  there.destroy()
  return missing
}

// A document or deck, after the engine started again: take what it has and
// send it what it did not get to keep. `flush` sends what is waiting and
// resolves once that is in.
export function useResend (runs, { kind, sheetId, ydoc, flushRef, canEditRef, onError }) {
  useEffect(() => {
    if (!runs) return
    ;(async () => {
      await flushRef.current()
      const { state } = await call(kind + ':state', { sheetId, withState: true })
      const missing = missingFrom(ydoc, fromB64(state))
      Y.applyUpdate(ydoc, fromB64(state), 'remote')
      if (missing && canEditRef.current) await call(kind + ':update', { sheetId, update: toB64(missing) })
    })().catch((err) => onError(err.message))
  }, [runs]) // eslint-disable-line react-hooks/exhaustive-deps
}
