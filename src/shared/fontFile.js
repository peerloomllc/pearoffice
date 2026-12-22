// Reading a .ttf or .otf file just far enough to name it and to refuse one
// that is damaged or not a font (proposals/2026-12-22-custom-fonts.md). Every
// device runs this before a font is handed to the system's font code.

const { cleanName } = require('./fonts')

const NOT_A_FONT = 'This is not a .ttf or .otf font PearOffice can use.'
const RESTRICTED = 'This font\'s licence does not allow sharing it, so it cannot be added.'
const NEEDED = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name']

// { family, bold, italic, variable, restricted }. Throws when it is not a
// well-formed font.
function readFont (bytes) {
  const size = bytes.byteLength
  const view = new DataView(bytes.buffer, bytes.byteOffset, size)
  const fail = () => { throw new Error(NOT_A_FONT) }
  if (size < 12) fail()
  const kind = view.getUint32(0)
  if (kind !== 0x00010000 && kind !== 0x4f54544f && kind !== 0x74727565) fail() // 1.0, 'OTTO', 'true'
  const count = view.getUint16(4)
  const listEnd = 12 + count * 16
  if (count < NEEDED.length || count > 100 || listEnd > size) fail()
  const tables = new Map()
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16
    const tag = String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3])
    const offset = view.getUint32(at + 8)
    const length = view.getUint32(at + 12)
    if (tables.has(tag) || offset < listEnd || offset + length > size) fail()
    tables.set(tag, { offset, length })
  }
  if (NEEDED.some((t) => !tables.has(t))) fail()
  if (!(tables.has('glyf') && tables.has('loca')) && !tables.has('CFF ') && !tables.has('CFF2')) fail()

  const head = tables.get('head')
  if (head.length < 54 || view.getUint32(head.offset + 12) !== 0x5f0f3cf5) fail()
  const macStyle = view.getUint16(head.offset + 44)
  let bold = !!(macStyle & 1)
  let italic = !!(macStyle & 2)
  let restricted = false
  const os2 = tables.get('OS/2')
  if (os2 && os2.length >= 64) {
    // fsType: 2 is Restricted, unless a freer level is set as well.
    const type = view.getUint16(os2.offset + 8) & 0xf
    restricted = !!(type & 2) && !(type & 12)
    const sel = view.getUint16(os2.offset + 62)
    bold = bold || !!(sel & 0x20)
    italic = italic || !!(sel & 1)
  }
  const family = familyOf(view, bytes, tables.get('name'))
  if (!family) fail()
  return { family, bold, italic, variable: hasWeightAxis(view, tables.get('fvar')), restricted }
}

// Name 1: the family with only regular, bold and italic in it, so a Light or
// Black font is a family of its own.
function familyOf (view, bytes, table) {
  if (table.length < 6) return null
  const count = view.getUint16(table.offset + 2)
  const strings = view.getUint16(table.offset + 4)
  let best = null
  for (let i = 0; i < count && 6 + (i + 1) * 12 <= table.length; i++) {
    const at = table.offset + 6 + i * 12
    if (view.getUint16(at + 6) !== 1) continue
    const platform = view.getUint16(at)
    const language = view.getUint16(at + 4)
    const length = view.getUint16(at + 8)
    const from = strings + view.getUint16(at + 10)
    if (from + length > table.length) continue
    const start = table.offset + from
    let text = ''
    if (platform === 3 || platform === 0) for (let j = 0; j + 1 < length; j += 2) text += String.fromCharCode(view.getUint16(start + j))
    else if (platform === 1) for (let j = 0; j < length; j++) text += String.fromCharCode(bytes[start + j])
    text = cleanName(text)
    const rank = platform === 3 ? (language === 0x409 ? 4 : 3) : platform === 0 ? 2 : 1
    if (text && (!best || rank > best.rank)) best = { text, rank }
  }
  return best && best.text
}

function hasWeightAxis (view, table) {
  if (!table || table.length < 16) return false
  const first = view.getUint16(table.offset + 4)
  const count = view.getUint16(table.offset + 8)
  const size = view.getUint16(table.offset + 10)
  for (let i = 0; i < count && size >= 20; i++) {
    const at = first + i * size
    if (at + 20 > table.length) return false
    if (view.getUint32(table.offset + at) === 0x77676874) return true // 'wght'
  }
  return false
}

module.exports = { readFont, NOT_A_FONT, RESTRICTED }
