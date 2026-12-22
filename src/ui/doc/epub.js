// Saving a document as EPUB 3, an e-book. It is made from the printable page
// (toHtml in docFiles.js): the same text and look, but the reader's own
// letter size, colours and pages, so sizes go out relative, columns as one
// column and tick boxes as signs. Pictures and added fonts are files inside.
//
// One content.xhtml holds the text; nav.xhtml lists its headings.

import * as fflate from 'fflate'
import { cssFamily, fontValue } from '../../shared/fonts.js'
import { fromB64 } from './pictures.js'

export const EPUB = 'application/epub+zip'
const BASE_PT = 11 // the size of text with no size set
const VOID = new Set(['area', 'br', 'col', 'hr', 'img', 'input', 'wbr'])
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' }

// eslint-disable-next-line no-control-regex
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const relative = (css) => css.replace(/([\d.]+)pt\b/g, (_, n) => Math.round(n / BASE_PT * 1000) / 1000 + 'rem')

function xhtml (node) {
  if (node.nodeType === 3) return esc(node.data)
  if (node.nodeType !== 1) return ''
  const tag = node.localName
  let out = '<' + tag
  for (const a of [...node.attributes]) if (/^[a-z][a-z0-9-]*$/.test(a.name)) out += ' ' + a.name + '="' + esc(a.name === 'style' ? relative(a.value) : a.value) + '"'
  return VOID.has(tag) ? out + '/>' : out + '>' + [...node.childNodes].map(xhtml).join('') + '</' + tag + '>'
}

const page = (title, lang, head, body) => '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="' + lang + '" xml:lang="' + lang + '"><head><meta charset="utf-8"/><title>' + esc(title) + '</title>' + head + '</head><body>' + body + '</body></html>'

// Headings [{ level, id, text }] as nested lists.
function contents (list) {
  const root = { level: 0, kids: [] }
  const path = [root]
  for (const h of list) {
    const node = { ...h, kids: [] }
    while (path[path.length - 1].level >= h.level) path.pop()
    path[path.length - 1].kids.push(node)
    path.push(node)
  }
  const ol = (kids) => '<ol>' + kids.map((k) => '<li><a href="content.xhtml#' + k.id + '">' + esc(k.text) + '</a>' + (k.kids.length ? ol(k.kids) : '') + '</li>').join('') + '</ol>'
  return ol(root.kids)
}

// html: the printable page. fonts: [{ font, data }] from fileFonts.js, the
// added fonts its text uses, `data` in base64.
export function toEpub (html, title, { fonts = [], lang = 'en', now = new Date() } = {}) {
  title = String(title || '').trim() || 'Untitled document'
  lang = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang) ? lang : 'en'
  const doc = new window.DOMParser().parseFromString(html, 'text/html')
  const files = {}
  const items = [] // the manifest's lines
  const add = (path, mime, bytes) => { files['OEBPS/' + path] = bytes; items.push('<item id="f' + items.length + '" href="' + path + '" media-type="' + mime + '"/>') }

  // Pictures, each once however often it is used.
  const seen = new Map()
  for (const img of [...doc.body.querySelectorAll('img')]) {
    const src = img.getAttribute('src') || ''
    const m = /^data:(image\/[a-z]+);base64,/.exec(src)
    if (!m || !EXT[m[1]]) { img.remove(); continue }
    if (!seen.has(src)) {
      const path = 'images/' + (seen.size + 1) + '.' + EXT[m[1]]
      add(path, m[1], fromB64(src.slice(m[0].length)))
      seen.set(src, path)
    }
    img.setAttribute('src', seen.get(src))
    if (!img.hasAttribute('alt')) img.setAttribute('alt', '')
  }
  // Tick boxes, links that mean something only in PearOffice, and columns.
  for (const box of [...doc.body.querySelectorAll('input')]) {
    const on = box.hasAttribute('checked')
    box.replaceWith(doc.createTextNode(on ? '\u2611' : '\u2610'))
  }
  for (const label of [...doc.body.querySelectorAll('label')]) {
    const span = doc.createElement('span')
    span.textContent = label.textContent
    label.replaceWith(span)
  }
  for (const a of [...doc.body.querySelectorAll('a')]) if (!/^(https?:|mailto:)/i.test(a.getAttribute('href') || '')) a.replaceWith(...a.childNodes)
  for (const c of [...doc.body.querySelectorAll('div[data-columns]')]) c.removeAttribute('style')

  const headings = []
  for (const h of [...doc.body.querySelectorAll('h1,h2,h3')]) {
    const text = h.textContent.replace(/\s+/g, ' ').trim()
    if (!text) continue
    h.setAttribute('id', 'h' + (headings.length + 1))
    headings.push({ level: Number(h.localName[1]), id: h.getAttribute('id'), text })
  }

  let css = ''
  fonts.forEach(({ font, data }, i) => {
    const bytes = fromB64(data)
    const otf = bytes[0] === 0x4f // 'OTTO'
    const path = 'fonts/' + (i + 1) + (otf ? '.otf' : '.ttf')
    add(path, otf ? 'font/otf' : 'font/ttf', bytes)
    css += '@font-face{font-family:' + cssFamily(fontValue(font.familyId)) + ';font-weight:' + font.weight + ';font-style:' + (font.italic ? 'italic' : 'normal') + ';src:url(' + path + ')}'
  })
  // The page's rules without its paper, base text and colours: those are the
  // reader's, which may be dark.
  const look = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('').replace(/@page\{[^}]*\}/, '').replace(/body\{[^}]*\}/, '')
    .replace(/background:#[0-9a-f]{6}/g, 'background:rgba(128,128,128,.15)').replace(/([;{])color:#[0-9a-f]{6}/g, '$1')
  css += 'body{overflow-wrap:break-word}' + relative(look) + 'ul[data-type=taskList] li>span{flex:none}mark{color:#1f2420!important}' // highlights are pale

  const u8 = fflate.strToU8
  add('style.css', 'text/css', u8(css))
  const empty = !doc.body.childNodes.length
  files['OEBPS/content.xhtml'] = u8(page(title, lang, '<link rel="stylesheet" type="text/css" href="style.css"/>', empty ? '<p></p>' : [...doc.body.childNodes].map(xhtml).join('')))
  const nav = headings.length ? contents(headings) : '<ol><li><a href="content.xhtml">' + esc(title) + '</a></li></ol>'
  files['OEBPS/nav.xhtml'] = u8(page(title, lang, '', '<nav epub:type="toc"><h1>' + esc(title) + '</h1>' + nav + '</nav>'))

  const id = window.crypto.getRandomValues(new Uint8Array(16))
  id[6] = (id[6] & 15) | 64
  id[8] = (id[8] & 63) | 128
  const uuid = [...id].map((b) => b.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')
  files['OEBPS/content.opf'] = u8('<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="' + lang + '"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    '<dc:identifier id="id">urn:uuid:' + uuid + '</dc:identifier><dc:title>' + esc(title) + '</dc:title><dc:language>' + lang + '</dc:language><meta property="dcterms:modified">' + now.toISOString().slice(0, 19) + 'Z</meta></metadata>' +
    '<manifest><item id="content" href="content.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' + items.join('') + '</manifest><spine><itemref idref="content"/></spine></package>')
  // The type comes first and is not compressed, so that readers can sniff it.
  return fflate.zipSync({
    mimetype: [u8(EPUB), { level: 0 }],
    'META-INF/container.xml': u8('<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    ...files
  })
}
