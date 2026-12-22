// A person's own fonts in a file (proposals/2026-12-22-custom-fonts.md).
//
// The top-level map `fonts` holds one entry per font file:
//   <familyId>-<weight>[i] -> { family, weight, italic, ref, hash, size }
// `ref` points at the bytes in the file's picture cores (worklet/pictures.js)
// and `weight` is '400', '700' or, for a variable font, '100 900'. Text and
// cells name a family by the value 'font:<familyId>', which is drawn with the
// CSS family po-<familyId>. The font's own name never goes into CSS.
//
// Any member can write anything here, so only entries of exactly this shape
// count, and only the first MAX_FONTS.

const MAP = 'fonts'
const MAX_FONTS = 12 // font files in a file
const MAX_FONT_BYTES = 5 * 1024 * 1024
const MAX_NAME = 80
const KEY = /^([0-9a-f]{16})-(400|700|var)(i?)$/
const VALUE = /^font:([0-9a-f]{16})$/
const CSS_ID = /\bpo-([0-9a-f]{16})\b/g
const WEIGHT = { 400: '400', 700: '700', var: '100 900' }

const familyIdOf = (value) => { const m = VALUE.exec(String(value || '')); return m ? m[1] : null }
const fontValue = (familyId) => 'font:' + familyId
const cssFamily = (value) => { const id = familyIdOf(value); return id ? 'po-' + id : null }

// A CSS font-family from the page or a pasted one, back to the stored value.
function valueFromCss (css) {
  const m = /^["']?po-([0-9a-f]{16})["']?(,|$)/.exec(String(css || '').trim())
  return m ? fontValue(m[1]) : null
}

const cssIds = (html) => new Set([...String(html).matchAll(CSS_ID)].map((m) => m[1]))

function cleanName (s) {
  // eslint-disable-next-line no-control-regex
  return String(s || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').trim().slice(0, MAX_NAME)
}

const entryKey = (familyId, font) => familyId + '-' + (font.variable ? 'var' : font.bold ? '700' : '400') + (font.italic ? 'i' : '')

// The file's fonts: [{ key, familyId, family, weight, italic, ref, hash, size }].
function fontsIn (doc) {
  const map = doc.getMap(MAP)
  const out = []
  for (const key of [...map.keys()].sort()) {
    const m = KEY.exec(key)
    const v = map.get(key)
    if (!m || !v || typeof v !== 'object' || typeof v.ref !== 'string' || !/^[0-9a-f]{64}$/.test(v.hash || '')) continue
    const family = cleanName(v.family)
    if (!family) continue
    out.push({ key, familyId: m[1], family, weight: WEIGHT[m[2]], italic: !!m[3], ref: v.ref, hash: v.hash, size: Number(v.size) || 0 })
    if (out.length >= MAX_FONTS) break
  }
  return out
}

// One entry per family, by name: [{ value, family, fonts }].
function familiesOf (fonts) {
  const by = new Map()
  for (const f of fonts || []) {
    if (!by.has(f.familyId)) by.set(f.familyId, { value: fontValue(f.familyId), family: f.family, fonts: [] })
    by.get(f.familyId).fonts.push(f)
  }
  return [...by.values()].sort((a, b) => a.family.localeCompare(b.family))
}

// The family's name for a stored value, for files that hold only names.
function familyName (fonts, value) {
  const id = familyIdOf(value)
  const f = id && (fonts || []).find((x) => x.familyId === id)
  return f ? f.family : null
}

// The same for an editor's JSON, in place: 'font:<id>' marks become names,
// for the files that hold only a font's name (.docx, .odt, .pptx, .odp).
function nameFonts (json, fonts) {
  const walk = (n) => {
    for (const m of n.marks || []) {
      if (m.type !== 'textStyle' || !m.attrs || !familyIdOf(m.attrs.fontFamily)) continue
      const name = familyName(fonts, m.attrs.fontFamily)
      m.attrs = { ...m.attrs, fontFamily: name ? name.replace(/[,"']/g, ' ') : null }
    }
    for (const c of n.content || []) walk(c)
  }
  if (json) walk(json)
  return json
}

module.exports = { MAP, MAX_FONTS, MAX_FONT_BYTES, familyIdOf, fontValue, cssFamily, valueFromCss, cssIds, cleanName, entryKey, fontsIn, familiesOf, familyName, nameFonts }
