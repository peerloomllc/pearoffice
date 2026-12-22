// Opening an EPUB as a document: the book's chapters, in reading order, as one
// piece of HTML that tidy (docFiles.js) then reads like any other. Text,
// headings, lists, tables, links and pictures come over, with bold, italic and
// alignment from the book's style sheets. Fonts, letter sizes and layout from
// the style sheets do not, and links inside the book become plain text.

import * as fflate from 'fflate'
import { toB64 } from './pictures.js'

export const NOT_EPUB = 'This is not an e-book PearOffice can read.'
const PROTECTED = 'This e-book is copy-protected, so it cannot be opened.'
// Scrambled fonts are not copy protection.
const FONT_SCRAMBLING = /^(http:\/\/www\.idpf\.org\/2008\/embedding|http:\/\/ns\.adobe\.com\/pdf\/enc#RC)$/
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr|image)$/i
const PICTURES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }
const TEXT_BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, td, th, dt, dd, div, blockquote, figcaption'
const HAS_BLOCK = 'p, h1, h2, h3, h4, h5, h6, ul, ol, table, div, blockquote, section, pre, dl, figure, img, hr'

function textOf (bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  const said = /^\s*<\?xml[^>]*encoding=["']([\w-]+)["']/.exec(fflate.strFromU8(bytes.subarray(0, 200), true))
  try { return new TextDecoder(said ? said[1] : 'utf-8').decode(bytes) } catch { return new TextDecoder().decode(bytes) }
}

const parseXml = (bytes) => new window.DOMParser().parseFromString(textOf(bytes).replace(/^\ufeff?\s*(<\?xml[^>]*\?>)?\s*/, ''), 'application/xml')
// Elements by name, whatever prefix the book gives them.
const named = (doc, name) => [...doc.getElementsByTagName('*')].filter((el) => el.nodeName.replace(/^.*:/, '') === name)

// `href` as seen from the file `from`, or null for one outside the book.
function resolve (from, href) {
  const path = String(href || '').split(/[#?]/)[0]
  if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path)) return null
  const out = path[0] === '/' ? [] : from.split('/').slice(0, -1)
  let plain = path
  try { plain = decodeURIComponent(path) } catch {}
  for (const part of plain.split('/')) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return out.join('/')
}

// The rules of a style sheet that say something about bold, italic, alignment
// or raised text: [{ selector, set: { property: value } }], in order.
function rulesOf (css) {
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{;]*(;|\{(?:[^{}]|\{[^{}]*\})*\})/g, '')
  const out = []
  for (const m of flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const set = {}
    for (const p of m[2].matchAll(/(?:^|;)\s*(font-style|font-weight|text-align|vertical-align)\s*:\s*([\w-]+)/gi)) set[p[1].toLowerCase()] = p[2].toLowerCase()
    if (Object.keys(set).length) out.push({ selector: m[1].trim(), set })
  }
  return out
}

// Put a chapter's style sheet looks on its text as plain HTML.
function applyLooks (body, rules) {
  const looks = new Map()
  for (const { selector, set } of rules) {
    let hit = []
    try { hit = body.querySelectorAll(selector) } catch {}
    for (const el of hit) looks.set(el, { ...looks.get(el), ...set })
  }
  const doc = body.ownerDocument
  const wrap = (el, tag) => {
    const w = doc.createElement(tag)
    while (el.firstChild) w.appendChild(el.firstChild)
    el.appendChild(w)
  }
  for (const [el, look] of looks) {
    const block = el.matches(TEXT_BLOCKS)
    const align = look['text-align']
    if (block && /^(center|right)$/.test(align || '')) {
      for (const b of el.querySelector(HAS_BLOCK) ? el.querySelectorAll('p, h1, h2, h3, h4, h5, h6') : [el]) {
        if (!(looks.get(b) || {})['text-align'] || b === el) b.setAttribute('style', 'text-align:' + align + ';' + (b.getAttribute('style') || ''))
      }
    }
    if (block && el.querySelector(HAS_BLOCK)) continue
    if (/^(italic|oblique)$/.test(look['font-style'] || '')) wrap(el, 'em')
    if (/^(bold|bolder|[6-9]00)$/.test(look['font-weight'] || '') && !el.closest('h1, h2, h3, h4, h5, h6')) wrap(el, 'strong')
    if (!block && /^(super|sub)$/.test(look['vertical-align'] || '')) wrap(el, look['vertical-align'] === 'sub' ? 'sub' : 'sup')
  }
}

// bytes: the .epub, its size already checked. { html, title }.
export function epubToHtml (bytes) {
  const files = fflate.unzipSync(bytes)
  const container = files['META-INF/container.xml']
  const root = container && named(parseXml(container), 'rootfile')[0]
  const opfPath = root && resolve('', root.getAttribute('full-path'))
  if (!opfPath || !files[opfPath]) throw new Error(NOT_EPUB)
  const locks = files['META-INF/encryption.xml']
  if (locks && named(parseXml(locks), 'EncryptionMethod').some((el) => el.parentElement.nodeName.endsWith('EncryptedData') && !FONT_SCRAMBLING.test(el.getAttribute('Algorithm')))) throw new Error(PROTECTED)

  const opf = parseXml(files[opfPath])
  const items = new Map(named(opf, 'item').map((el) => [el.getAttribute('id'), el]))
  const chapters = named(opf, 'itemref').map((el) => items.get(el.getAttribute('idref')))
    // The contents list is made of links inside the book.
    .filter((el) => el && !/(^|\s)nav(\s|$)/.test(el.getAttribute('properties') || ''))
    .map((el) => resolve(opfPath, el.getAttribute('href')))
    .filter((path) => path && files[path] && /\.(x?html?|xml)$/i.test(path))
  if (!chapters.length) throw new Error(NOT_EPUB)

  const sheets = new Map()
  const sheet = (path) => {
    if (!sheets.has(path)) sheets.set(path, files[path] ? rulesOf(textOf(files[path])) : [])
    return sheets.get(path)
  }
  const pictures = new Map()
  const picture = (path) => {
    if (!pictures.has(path)) {
      const mime = path && files[path] && PICTURES[(/\.([^.]+)$/.exec(path) || [])[1]?.toLowerCase()]
      pictures.set(path, mime ? 'data:' + mime + ';base64,' + toB64(files[path]) : null)
    }
    return pictures.get(path)
  }

  let html = ''
  for (const path of chapters) {
    // XHTML's <a id="x"/> would stay open when read as HTML.
    const text = textOf(files[path]).replace(/<([a-z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/>/gi, (all, tag, attrs) => (VOID.test(tag) ? all : '<' + tag + attrs + '></' + tag + '>'))
    const doc = new window.DOMParser().parseFromString(text, 'text/html')
    const body = doc.body
    if (!body) continue
    const rules = [...doc.querySelectorAll('link[href], style')].flatMap((el) => (el.localName === 'style' ? rulesOf(el.textContent) : /stylesheet/i.test(el.getAttribute('rel') || '') ? sheet(resolve(path, el.getAttribute('href'))) : []))
    // A cover is often one picture inside an SVG.
    for (const svg of [...body.querySelectorAll('svg')]) {
      const inner = [...svg.querySelectorAll('image')]
      if (inner.length !== 1) continue
      const img = doc.createElement('img')
      img.setAttribute('src', inner[0].getAttribute('xlink:href') || inner[0].getAttribute('href') || '')
      svg.replaceWith(img)
    }
    for (const img of [...body.querySelectorAll('img')]) {
      const src = img.getAttribute('src') || ''
      if (/^data:/i.test(src)) continue
      const data = picture(resolve(path, src))
      if (data) img.setAttribute('src', data)
    }
    applyLooks(body, rules)
    for (const a of [...body.querySelectorAll('a')]) if (!/^\s*(https?:|mailto:)/i.test(a.getAttribute('href') || '')) a.replaceWith(...a.childNodes)
    // A paragraph around only a picture would leave an empty line.
    for (const p of [...body.querySelectorAll('p')]) if (!p.textContent.trim() && p.querySelector('img')) p.replaceWith(...p.childNodes)
    // A picture in a heading goes above it: a heading holds only text here.
    for (const img of [...body.querySelectorAll('h1 img, h2 img, h3 img, h4 img, h5 img, h6 img')]) img.closest('h1, h2, h3, h4, h5, h6').before(img)
    // Blank lines books use for space: at either end of a heading or paragraph,
    // and paragraphs with nothing else in them.
    const blank = (n) => n && n.nodeName !== 'IMG' && !n.textContent.trim() && !(n.querySelector && n.querySelector('img'))
    for (const el of [...body.querySelectorAll('h1, h2, h3, h4, h5, h6, p')]) {
      while (blank(el.firstChild)) el.firstChild.remove()
      while (blank(el.lastChild)) el.lastChild.remove()
      if (!el.textContent.trim() && !el.querySelector('img') && !el.closest('li, td, th')) el.remove()
    }
    // PearOffice's own e-books (epub.js): the tick is text there and sizes are
    // relative.
    for (const tick of [...body.querySelectorAll('li[data-type="taskItem"] > span:first-child')]) tick.remove()
    for (const el of [...body.querySelectorAll('[style]')]) el.setAttribute('style', el.getAttribute('style').replace(/\bpo-[0-9a-f]{16}\s*,?/g, '').replace(/([\d.]+)rem\b/g, (_, n) => Math.round(n * 11 * 10) / 10 + 'pt'))
    // Names that mean something else to tidy.
    for (const el of [...body.querySelectorAll('[class], [id], [data-picture-group]')]) for (const a of ['class', 'id', 'data-picture-group']) el.removeAttribute(a)
    if (!body.textContent.trim() && !body.querySelector('img')) continue
    // A chapter that starts with a heading, or pictures above one, starts a page.
    let first = body.querySelector('h1, h2, h3, p, img, table, ul, ol, blockquote')
    while (first && first.tagName === 'IMG') first = first.nextElementSibling
    if (html && first && /^H[123]$/.test(first.tagName)) html += '<div data-page-break=""></div>'
    html += body.innerHTML
  }
  const title = named(opf, 'title')[0]
  return { html, title: title ? title.textContent.replace(/\s+/g, ' ').trim().slice(0, 200) : '' }
}
