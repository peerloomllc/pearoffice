// Excel's wildcards, for every function that takes them: * is any text, ? is
// one character, ~ before either makes it a plain one. Case does not matter.
//
// The pattern is cut at its stars and each piece is looked for once, left to
// right, so no pattern takes much longer than its length times the text's.

const { spend } = require('./limits')

const hasWildcard = (s) => typeof s === 'string' && /[*?~]/.test(s)

// Upper case, one character for one (so positions stay the same).
function fold (s) {
  const up = s.toUpperCase()
  if (up.length === s.length) return up
  let out = ''
  for (const ch of s) { const u = ch.toUpperCase(); out += u.length === ch.length ? u : ch }
  return out
}

// Pieces between stars: { text, any: which characters are ?, or null }.
function pieces (pattern) {
  const out = [{ text: '', any: null }]
  for (let i = 0; i < pattern.length; i++) {
    const last = out[out.length - 1]
    let ch = pattern[i]
    if (ch === '*') { out.push({ text: '', any: null }); continue }
    if (ch === '?') (last.any = last.any || new Set()).add(last.text.length)
    else if (ch === '~' && i + 1 < pattern.length) ch = pattern[++i]
    last.text += ch
  }
  for (const p of out) p.text = fold(p.text)
  return out
}

function isAt (s, piece, at) {
  const { text, any } = piece
  if (at < 0 || at + text.length > s.length) return false
  if (!any) return s.startsWith(text, at)
  for (let i = 0; i < text.length; i++) if (s[at + i] !== text[i] && !any.has(i)) return false
  return true
}

function findPiece (s, piece, from) {
  const { text, any } = piece
  const left = s.length - from
  spend(Math.ceil(left * (any ? text.length / 8 : 1 + text.length / 256) / 16))
  if (!any) return s.indexOf(text, from)
  for (let at = from; at + text.length <= s.length; at++) if (isAt(s, piece, at)) return at
  return -1
}

function wildcard (pattern) {
  const parts = pieces(String(pattern))
  const first = parts[0]
  const last = parts[parts.length - 1]
  const shortest = parts.reduce((n, p) => n + p.text.length, 0)
  return {
    // Does the whole text fit the pattern?
    test (text) {
      if (text.length < shortest) return false
      const s = fold(text)
      if (parts.length === 1) return s.length === shortest && isAt(s, first, 0)
      const end = s.length - last.text.length
      if (!isAt(s, first, 0) || !isAt(s, last, end)) return false
      let at = first.text.length
      for (let i = 1; i < parts.length - 1; i++) {
        at = findPiece(s, parts[i], at)
        if (at === -1) return false
        at += parts[i].text.length
      }
      return at <= end
    },
    // Where the pattern first occurs in the text, from a position on, or -1.
    search (text, from = 0) {
      const s = fold(text)
      let at = from
      let start = -1
      for (const p of parts) {
        at = findPiece(s, p, at)
        if (at === -1) return -1
        if (start === -1) start = at
        at += p.text.length
      }
      return start
    }
  }
}

module.exports = { wildcard, hasWildcard }
