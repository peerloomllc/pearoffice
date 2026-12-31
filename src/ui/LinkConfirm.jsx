// The pop-ups for linking a device (src/worklet/linking.js). The device with
// the files asks before it hands anything over, and both devices show the same
// number. Rendered once in App.jsx: the question can come on any screen, and
// the page may have been loaded again since (link:status).

import React, { useEffect, useState } from 'react'
import { call, on } from './bridge.js'
import { haptic } from './haptic.js'
import { isMobile } from './save.js'
import { cancelLink, finishLink } from './takeIdentity.js'
import { Popup } from './windows.jsx'

const ASK = 'pearoffice:askToLink'

// The new device's own question, before it looks for the other one: true to go on.
export function askToLink () {
  return new Promise((resolve) => window.dispatchEvent(new CustomEvent(ASK, { detail: resolve })))
}

function Ask ({ title, text, number, yes, onNo, onYes }) {
  return (
    <Popup title={title} className='link-popup' confirm={yes} haptic='success' cancel={yes || number ? 'Cancel' : 'OK'} onConfirm={onYes} onClose={onNo}>
      <p>{text}</p>
      {number && <div className='link-number'>{number.slice(0, 3)} {number.slice(3)}</div>}
    </Popup>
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
      <Ask
        key={'ask' + ask.id} title='Link this device?' number={ask.number}
        text={(ask.name || 'Another device') + ' wants to join your PearOffice. Only choose Link if it shows the same number:'}
        onNo={() => answer(false)} yes='Link' onYes={() => answer(true)}
      />
    )
  }
  if (number) {
    return <Ask key='number' title='Almost done' text='Check that your other device shows the same number, then choose Link there.' number={number} onNo={() => { setNumber(null); cancelLink() }} />
  }
  if (info) return <Ask key='info' {...info} onNo={() => setInfo(null)} />
  if (first) {
    const go = (yes) => { setFirst(null); first.answer(yes) }
    return (
      <Ask
        key='first' title={'Link this ' + (isMobile() ? 'phone' : 'computer') + ' to another device?'}
        text='Only go on if you made this link yourself on your own device. The two will then share everything in PearOffice.'
        onNo={() => go(false)} yes='Link' onYes={() => go(true)}
      />
    )
  }
  return null
}
