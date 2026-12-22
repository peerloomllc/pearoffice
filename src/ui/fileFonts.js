// The fonts a file carries, loaded for drawing and for PDFs
// (proposals/2026-12-22-custom-fonts.md). Each goes to the page as the CSS
// family po-<id>; text shows in Sans until its font has arrived.

import { useEffect, useMemo, useState } from 'react'
import { call } from './bridge.js'
import { fromB64 } from './doc/pictures.js'
import { MAP, fontsIn, fontValue, cssFamily, cssIds } from '../shared/fonts.js'

const RETRY_MS = 15000
const NONE = []

// Fetched bytes (base64) of the open files' fonts, checked by the worklet.
const bytes = new Map() // sheetId + key + hash -> Promise<base64>
const idOf = (sheetId, f) => sheetId + ' ' + f.key + ' ' + f.hash
function bytesOf (sheetId, f) {
  const id = idOf(sheetId, f)
  if (!bytes.has(id)) {
    const p = call('font:get', { sheetId, key: f.key }).then((r) => r.data)
    p.catch(() => bytes.delete(id))
    bytes.set(id, p)
  }
  return bytes.get(id)
}

// The fonts in a document's or deck's own copy, kept up to date.
export function useDocFonts (ydoc) {
  const [fonts, setFonts] = useState(() => fontsIn(ydoc))
  useEffect(() => {
    const map = ydoc.getMap(MAP)
    const read = () => setFonts(fontsIn(ydoc))
    read()
    map.observe(read)
    return () => map.unobserve(read)
  }, [ydoc])
  return fonts
}

// Load a file's fonts while it is open. Returns a number that goes up as each
// one is ready, for whoever measures text.
export function useFileFonts (sheetId, list) {
  const [loaded, setLoaded] = useState(0)
  const sig = (list || NONE).map((f) => f.key + f.hash).join()
  const fonts = useMemo(() => list || NONE, [sig]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let gone = false
    let timer = null
    const faces = []
    const load = async (wanted) => {
      const missing = []
      for (const f of wanted) {
        let data
        try { data = await bytesOf(sheetId, f) } catch { missing.push(f); continue }
        if (gone) return
        try {
          const face = new window.FontFace(cssFamily(fontValue(f.familyId)), fromB64(data).buffer, { weight: f.weight, style: f.italic ? 'italic' : 'normal' })
          await face.load()
          if (gone) return
          document.fonts.add(face)
          faces.push(face)
          setLoaded((n) => n + 1)
        } catch {} // the system would not take it: the text stays in Sans
      }
      if (missing.length && !gone) timer = setTimeout(() => load(missing), RETRY_MS)
    }
    load(fonts)
    return () => {
      gone = true
      clearTimeout(timer)
      for (const face of faces) document.fonts.delete(face)
      for (const f of fonts) bytes.delete(idOf(sheetId, f))
    }
  }, [sheetId, fonts])
  return loaded
}

// The fonts a printable page's text uses: [{ font, data }], data in base64.
// One that cannot be fetched is left out and its text shows in Sans.
export async function usedFonts (html, sheetId, fonts) {
  const used = cssIds(html)
  const out = []
  for (const font of fonts || []) {
    if (!used.has(font.familyId)) continue
    try { out.push({ font, data: await bytesOf(sheetId, font) }) } catch {}
  }
  return out
}

// A printable page with those fonts put in as data: URLs.
export async function embedFonts (html, sheetId, fonts) {
  if (!fonts || !fonts.length) return html
  let css = ''
  for (const { font: f, data } of await usedFonts(html, sheetId, fonts)) {
    css += '@font-face{font-family:' + cssFamily(fontValue(f.familyId)) + ';font-weight:' + f.weight + ';font-style:' + (f.italic ? 'italic' : 'normal') + ';src:url(data:font/ttf;base64,' + data + ')}'
  }
  return css ? html.replace('</head>', () => '<style>' + css + '</style></head>') : html
}
