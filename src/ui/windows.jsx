// What opens over the app (DESIGN-RULES.md, 9 and 10): a panel, for choosing
// and editing, and a pop-up, for an error or a question. Both take the focus,
// so a screen reader reads them, keep the Tab key inside, close with Esc and
// Android's Back button and give the focus back.

import React, { useContext, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleNotch } from '@phosphor-icons/react'
import { TabContext } from './tabContext.js'

const windows = [] // { box, close }, the newest last

// The one on top: not one in a tab that is not shown, nor under slides being presented.
const top = () => (document.querySelector('.show, .presenter') ? null : windows.filter((w) => w.box.getClientRects().length).pop())

// On a wide screen the grid or slide can be used beside Find and the chart panels.
const modal = (box) => window.getComputedStyle(box).pointerEvents !== 'none'

// What had the focus last outside a window: for when what opened one is gone,
// such as a menu item.
let outside = null

function giveBack (before) {
  if (document.activeElement && document.activeElement !== document.body) return
  const to = before && before.isConnected && before !== document.body ? before : outside
  if (!to || !to.isConnected) return
  const mobile = !!(window.pearoffice && window.pearoffice.platform === 'mobile')
  // A text editor puts its cursor back too; plain focus() puts it at the start.
  // On phones skip jumping back into the document so the keyboard closes cleanly.
  if (to.editor) {
    if (!mobile) to.editor.view.focus()
  // Back in a panel the page may scroll: the phone's keyboard comes up over it.
  } else to.focus({ preventScroll: !to.closest('.panel-backdrop') })
}

function stops (box) {
  return [...box.querySelectorAll('button, input, select, textarea, a[href], [tabindex], [contenteditable="true"]')].filter((el) =>
    !el.disabled && el.tabIndex >= 0 && el.getClientRects().length &&
    !(el.type === 'radio' && !el.checked && box.querySelector('input[name="' + el.name + '"]:checked')))
}

function onKey (e, w) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    w.close()
  }
  if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey || !modal(w.box)) return
  const all = stops(w.box)
  const at = all.indexOf(document.activeElement)
  if (all.length && w.box.contains(document.activeElement) && (e.shiftKey ? at > 0 : at < all.length - 1)) return
  e.preventDefault()
  e.stopPropagation()
  if (all.length) all[e.shiftKey ? all.length - 1 : 0].focus()
}

// Not in the tests that load a screen's file without a page.
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    if (!e.target.closest('.panel-backdrop, .popup-backdrop, [role="menu"]')) outside = e.target
  })
  // Keys while the focus is not in the window on top, for example after its
  // button went away.
  window.addEventListener('keydown', (e) => {
    const w = top()
    if (w && !w.box.contains(e.target) && modal(w.box)) onKey(e, w)
  }, true)
}

// Android's Back button (App.jsx): true when there was something to close.
export function closeTop () {
  const w = top()
  if (w) w.close()
  return !!w
}

// Puts `box` on top. Returns what takes it away again.
export function addWindow (box, close) {
  const w = { box, close }
  windows.push(w)
  return () => { windows.splice(windows.indexOf(w), 1) }
}

function useWindow (ref, onClose) {
  const [before] = useState(() => document.activeElement)
  const close = useRef(null)
  close.current = onClose
  useEffect(() => {
    const box = ref.current
    const remove = addWindow(box, () => close.current())
    if (!box.contains(document.activeElement) && !document.querySelector('.show, .presenter')) box.firstElementChild.focus({ preventScroll: true })
    return () => {
      remove()
      giveBack(before)
      if (!windows.length && window.pearoffice && window.pearoffice.os === 'ios') window.scrollTo(0, 0)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Keys in a window are not for what is behind it.
  return (e) => {
    e.stopPropagation()
    const w = top()
    if (w && w.box === ref.current && !e.defaultPrevented) onKey(e, w)
  }
}

// The dimmed layer around a panel, its only child. A press beside the panel closes it.
export function Backdrop ({ className = '', onClose, children }) {
  const ref = useRef(null)
  // Over the panels already open, wherever it is in the page: an invite link
  // can open Join while Share is open.
  const [zIndex] = useState(() => Math.max(19, ...windows.map((w) => w.box.style.zIndex)) + 1)
  const keys = useWindow(ref, onClose)
  return (
    <div ref={ref} style={{ zIndex }} className={'panel-backdrop' + (className && ' ' + className)} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }} onKeyDown={keys}>
      {React.cloneElement(children, { tabIndex: -1, 'aria-modal': !className })}
    </div>
  )
}

// A centered card: a title, text and one button, or two with Cancel on the
// left. Esc and Back do the same as the left one, unless it has an `onCancel`
// of its own. `busy`: a spinner, and no way out until it is done.
export function Popup ({ title, className = '', children, confirm, danger = false, disabled = false, onConfirm, onClose, onCancel = onClose, cancel = onConfirm ? 'Cancel' : 'OK', busy = false, haptic, footer }) {
  const ref = useRef(null)
  const id = useId()
  const { active } = useContext(TabContext)
  const keys = useWindow(ref, () => { if (!busy && onClose) onClose() })
  return createPortal(
    <div ref={ref} className='popup-backdrop' hidden={!active} onKeyDown={keys}>
      <div className={'popup' + (className && ' ' + className)} role='alertdialog' aria-modal='true' aria-labelledby={id + 'title'} aria-describedby={id + 'text'} tabIndex={-1}>
        {busy && <CircleNotch className='join-spinner' size={32} aria-hidden='true' />}
        <h2 id={id + 'title'}>{title}</h2>
        <div id={id + 'text'} className='popup-text'>{children}</div>
        {!busy && onClose && (
          <div className='popup-buttons'>
            <button type='button' className={cancel === 'OK' ? 'primary' : undefined} onClick={onCancel}>{cancel}</button>
            {onConfirm && <button type='button' className={danger ? 'danger' : 'primary'} data-haptic={haptic} disabled={disabled} onClick={onConfirm}>{confirm}</button>}
          </div>
        )}
        {footer}
      </div>
    </div>,
    document.body
  )
}

// Something went wrong: `text`, or nothing while it is empty.
export function ErrorPopup ({ text, title = 'That did not work', onClose }) {
  return text ? <Popup key={text} title={title} onClose={onClose}><p>{text}</p></Popup> : null
}
