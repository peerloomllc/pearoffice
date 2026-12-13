// Per-device display preferences, kept in the page's storage. Settings and
// the editors both read them; `pearoffice:pref` tells open views a value
// changed.
import { useEffect, useState } from 'react'

export const TOOLBAR_KEY = 'pearoffice:toolbar'

export function readPref (key) {
  try { return window.localStorage.getItem(key) } catch { return null }
}

export function writePref (key, value) {
  try { window.localStorage.setItem(key, value) } catch {}
  window.dispatchEvent(new window.CustomEvent('pearoffice:pref', { detail: { key, value } }))
}

export function toolbarPref () {
  return readPref(TOOLBAR_KEY) === 'bottom' ? 'bottom' : 'top'
}

export function applyToolbar (pref = toolbarPref()) {
  const root = document.documentElement
  if (pref === 'bottom') root.dataset.toolbar = 'bottom'
  else delete root.dataset.toolbar
}

export function setToolbarPref (pref) {
  const v = pref === 'bottom' ? 'bottom' : 'top'
  writePref(TOOLBAR_KEY, v)
  applyToolbar(v)
}

export function useToolbarBottom () {
  const [bottom, setBottom] = useState(() => toolbarPref() === 'bottom')
  useEffect(() => {
    const onPref = (e) => { if (e.detail && e.detail.key === TOOLBAR_KEY) setBottom(e.detail.value === 'bottom') }
    const onStorage = (e) => { if (!e.key || e.key === TOOLBAR_KEY) { const v = toolbarPref(); applyToolbar(v); setBottom(v === 'bottom') } }
    window.addEventListener('pearoffice:pref', onPref)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('pearoffice:pref', onPref)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return bottom
}

// Place a fixed menu or palette below its button, or above it when the button
// sits in the bottom half of the screen (such as a bottom toolbar).
export function popAt (button, width = 200) {
  const r = button.getBoundingClientRect()
  const left = Math.max(4, Math.min(r.left, window.innerWidth - width))
  if (r.bottom > window.innerHeight * 0.6) return { position: 'fixed', top: 'auto', bottom: Math.max(4, window.innerHeight - r.top + 4), left }
  return { position: 'fixed', top: r.bottom + 4, left }
}
