// The pop-ups for linking a device (src/worklet/linking.js). The device with
// the files asks before it hands anything over, and both devices show the same
// number. Rendered once in App.jsx: the question can come on any screen, and
// the page may have been loaded again since (link:status).

import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { call, on } from './bridge.js'
import { haptic } from './haptic.js'
import { isMobile } from './save.js'
import { cancelLink, finishLink } from './takeIdentity.js'

const ASK = 'pearoffice:askToLink'

// The new device's own question, before it looks for the other one: true to go on.
export function askToLink () {
  return new Promise((resolve) => window.dispatchEvent(new CustomEvent(ASK, { detail: resolve })))
}

// Android's Back button presses the `close` button of what is on top (App.jsx).
function Modal ({ title, text, number, no, yes, onNo, onYes }) {
  const box = useRef(null)
  useEffect(() => { if (box.current) box.current.focus() }, [])
  return createPortal(
    <div className='panel-backdrop link-modal-backdrop'>
      <div className='seeder-modal link-modal' role='alertdialog' aria-modal='true' aria-label={title} tabIndex={-1} ref={box}>
        <h3>{title}</h3>
        <p className='muted'>{text}</p>
        {number && <div className='link-number'>{number.slice(0, 3)} {number.slice(3)}</div>}
        <div className='actions pair'>
          <button type='button' className={no === 'OK' ? 'close primary' : 'close'} onClick={onNo}>{no}</button>
          {yes && <button type='button' className='primary' data-haptic='success' onClick={onYes}>{yes}</button>}
        </div>
      </div>
    </div>,
    document.body
  )
}

export function LinkConfirm () {
  const [first, setFirst] = useState(null) // askToLink's answer
  const [ask, setAsk] = useState(null) // the device with the files: { id, name, number }
  const [number, setNumber] = useState(null) // the new device
  const [info, setInfo] = useState(null)

  useEffect(() => {
    call('link:status').then((s) => {
      if (s.ask) setAsk(s.ask)
      if (s.number) setNumber(s.number)
      if (s.joined) finishLink()
    }).catch(() => {})
    const onFirst = (e) => setFirst({ answer: e.detail })
    window.addEventListener(ASK, onFirst)
    const offs = [
      on('link:ask', (q) => { haptic(); setInfo(null); setAsk(q) }),
      on('link:askGone', ({ id }) => setAsk((a) => (a && a.id === id ? null : a))),
      on('link:number', (d) => setNumber(d.number)),
      on('link:joined', () => finishLink())
    ]
    return () => { window.removeEventListener(ASK, onFirst); for (const off of offs) if (typeof off === 'function') off() }
  }, [])

  async function answer (yes) {
    const { id } = ask
    setAsk(null)
    const r = await call('link:answer', { id, yes }).catch(() => null)
    if (!r || !r.ok) setInfo({ title: 'Could not link', text: 'The other device is no longer waiting. Nothing was shared. Try again.' })
    else if (!yes) setInfo({ title: 'Link closed', text: 'Nothing was shared. Someone else may have seen the link, so it no longer works. Make a new one if you want to link a device.' })
  }

  if (ask) {
    return (
      <Modal
        key={'ask' + ask.id} title='Link this device?' number={ask.number}
        text={(ask.name || 'Another device') + ' wants to join your PearOffice. Only choose Link if it shows the same number:'}
        no='Cancel' onNo={() => answer(false)} yes='Link' onYes={() => answer(true)}
      />
    )
  }
  if (number) {
    return <Modal key='number' title='Almost done' text='Check that your other device shows the same number, then choose Link there.' number={number} no='Cancel' onNo={() => { setNumber(null); cancelLink() }} />
  }
  if (info) return <Modal key='info' {...info} no='OK' onNo={() => setInfo(null)} />
  if (first) {
    const go = (yes) => { setFirst(null); first.answer(yes) }
    return (
      <Modal
        key='first' title={'Link this ' + (isMobile() ? 'phone' : 'computer') + ' to another device?'}
        text='Only go on if you made this link yourself on your own device. The two will then share everything in PearOffice.'
        no='Cancel' onNo={() => go(false)} yes='Link' onYes={() => go(true)}
      />
    )
  }
  return null
}
