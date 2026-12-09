// AutoComplete while typing in a cell, as in Excel and Calc: when what has
// been typed starts a text value already in the same column, the rest of it
// is offered, selected, after the caret; Enter or Tab keeps it, typing on
// replaces it and Backspace or Delete drops it.

// The column's text values, for suggestions: col -> [{ row, text }].
// Formulas, numbers and empty cells are left out (Excel offers text only).
export function columnTexts (cells) {
  const byCol = new Map()
  for (const c of cells) {
    const text = typeof c.input === 'string' ? c.input : ''
    if (!text || text[0] === '=' || isNumberLike(text)) continue
    let list = byCol.get(c.col)
    if (!list) byCol.set(c.col, (list = []))
    list.push({ row: c.row, text })
  }
  return byCol
}

function isNumberLike (s) {
  return /^\s*[-+]?(\d[\d,]*\.?\d*|\.\d+)(e[-+]?\d+)?\s*%?\s*$/i.test(s)
}

// The value to offer for `typed` in (row, col), or null. A value typed more
// often in the column wins; on a tie, the one nearest the row.
export function suggestion (texts, row, typed) {
  if (!texts || !typed || typed[0] === '=' || typed[0] === '@' || isNumberLike(typed)) return null
  const low = typed.toLowerCase()
  const found = new Map() // lower-case text -> { text, count, near }
  for (const t of texts) {
    if (t.row === row || t.text.length <= typed.length) continue
    const key = t.text.toLowerCase()
    if (!key.startsWith(low)) continue
    const near = Math.abs(t.row - row)
    const f = found.get(key)
    if (!f) found.set(key, { text: t.text, count: 1, near })
    else {
      f.count++
      if (near < f.near) { f.near = near; f.text = t.text }
    }
  }
  let best = null
  for (const f of found.values()) {
    if (!best || f.count > best.count || (f.count === best.count && f.near < best.near)) best = f
  }
  return best ? best.text : null
}
