// Page size and where pages end (proposals/2026-12-04-document-page-layout.md).
// A document's page is A4 or Letter (`meta.pageSize`; unset is the device's
// default, Letter in the US), with 20 mm margins. PDF, printing and .docx
// and .odt exports use it, and Show page breaks lays the document out off
// screen with the same page (`measurePages`) and works out which block each
// exported page starts with (`paginate`).

export const PAGE_SIZES = {
  a4: { label: 'A4', mm: [210, 297], css: 'A4', twips: [11906, 16838] },
  letter: { label: 'Letter', mm: [215.9, 279.4], css: 'letter', twips: [12240, 15840] }
}
export const MARGIN_MM = 20
const PX_MM = 96 / 25.4

// Letter where the device is set to the US, A4 elsewhere.
export function defaultPageSize (lang = typeof navigator !== 'undefined' ? navigator.language : '') {
  let region = ''
  try { region = new Intl.Locale(lang || 'en').maximize().region || '' } catch { region = (/[-_]([A-Za-z]{2})\b/.exec(lang || '') || [])[1] || '' }
  return region.toUpperCase() === 'US' ? 'letter' : 'a4'
}

export const okPageSize = (v) => (Object.hasOwn(PAGE_SIZES, v) ? v : null)

// The document's page size: its own, else this device's default.
export function pageSizeOf (ydoc) {
  return okPageSize(ydoc && ydoc.getMap('meta').get('pageSize')) || defaultPageSize()
}

// The space inside the margins, in CSS pixels.
export function contentBox (size) {
  const [w, h] = (PAGE_SIZES[size] || PAGE_SIZES.a4).mm
  return { width: (w - 2 * MARGIN_MM) * PX_MM, height: (h - 2 * MARGIN_MM) * PX_MM }
}

// --- where pages end ----------------------------------------------------------

const ORPHANS = 2 // Chromium's defaults for orphans and widows
const WIDOWS = 2
const EPS = 0.5

// Where each page after the first starts, from the measured top-level
// blocks: [{ index, page }], `index` the block the page starts in or with.
// Each block is { top, bottom (border box, page pixels), forced (a manual
// break: the next page starts at its top), heading (keeps with what follows),
// text (pieces are lines, with orphans and widows), pieces: [{ top, bottom }]
// where it may break inside (lines, table rows, pictures), or none }.
// This follows Chromium's printing: a block that does not fit moves to the
// next page unless it can break inside, margins at an unforced break are
// dropped, a heading does not end a page, and something always fits.
export function paginate (blocks, pageHeight) {
  const out = []
  let pageTop = 0
  let page = 1
  let startIndex = 0 // the block the current page starts with
  const start = (index, top) => {
    page++
    pageTop = top
    startIndex = index
    out.push({ index, page })
  }
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (b.forced) {
      if (i > 0) start(i + 1 < blocks.length ? i + 1 : i, b.top)
      continue
    }
    for (let guard = 0; guard < 1000 && b.bottom > pageTop + pageHeight + EPS; guard++) {
      const limit = pageTop + pageHeight + EPS
      const pieces = (b.pieces || []).filter((p) => p.top >= pageTop - EPS)
      let k = pieces.findIndex((p) => p.bottom > limit)
      if (b.text && k > 0) {
        // Orphans and widows, counted over the lines still to place.
        if (pieces.length - k < WIDOWS) k = pieces.length - WIDOWS
        if (k < ORPHANS) k = 0
      }
      if (k > 0) { start(i, pieces[k].top); continue }
      // The whole block moves to the next page, taking the headings right
      // before it along, unless that would leave the page empty.
      let j = i
      while (j - 1 > startIndex && blocks[j - 1].heading) j--
      if (j === startIndex || blocks[j].top <= pageTop + EPS) {
        // Already at the top of a page and still too tall: it runs on.
        start(i, pageTop + pageHeight)
        continue
      }
      start(j, blocks[j].top)
    }
  }
  // The same block can start more than one page (a long paragraph).
  return out
}

// Measure the printable page's blocks laid out in `doc` (an iframe's
// document holding toHtml's page), for paginate. Positions are relative to
// the body's top.
export function measureBlocks (doc) {
  const body = doc.body
  const base = body.getBoundingClientRect().top
  const view = doc.defaultView
  const rel = (r) => ({ top: r.top - base, bottom: r.bottom - base })
  const lines = (el) => {
    const rects = []
    const walker = doc.createTreeWalker(el, 4)
    const range = doc.createRange()
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.nodeValue.trim()) continue
      range.selectNodeContents(t)
      for (const r of range.getClientRects()) if (r.height > 0) rects.push(rel(r))
    }
    for (const x of el.querySelectorAll('img, br, input')) { const r = x.getBoundingClientRect(); if (r.height > 0) rects.push(rel(r)) }
    rects.sort((a, b) => a.top - b.top)
    const out = []
    for (const r of rects) {
      const last = out[out.length - 1]
      if (last && r.top < last.bottom - 1) last.bottom = Math.max(last.bottom, r.bottom)
      else out.push({ ...r })
    }
    return out
  }
  return [...body.children].map((el) => {
    const r = rel(el.getBoundingClientRect())
    const tag = el.tagName
    const b = { top: r.top, bottom: r.bottom }
    if (el.hasAttribute('data-page-break')) return { ...b, forced: true }
    if (/^H[1-6]$/.test(tag)) b.heading = true
    if (tag === 'TABLE') b.pieces = [...el.querySelectorAll('tr')].map((x) => rel(x.getBoundingClientRect()))
    else if (tag === 'IMG' || (tag === 'A' && el.querySelector('img') && !el.textContent.trim())) b.pieces = []
    else if (el.querySelector('img') && !el.textContent.trim()) b.pieces = [...el.querySelectorAll('img')].map((x) => rel(x.getBoundingClientRect()))
    else {
      b.pieces = lines(el)
      b.text = /^(P|H[1-6]|PRE)$/.test(tag)
    }
    if (view && view.getComputedStyle(el).breakInside === 'avoid') b.pieces = []
    return b
  })
}

// Lay out a printable page (toHtml) off screen at the page's width and say
// where each page starts: [{ index, page }] over the body's top-level blocks,
// and `count`, the number of top-level blocks seen.
export function measurePages (html, size) {
  return new Promise((resolve, reject) => {
    const box = contentBox(size)
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    Object.assign(frame.style, { position: 'fixed', left: '-20000px', top: '0', width: box.width + 'px', height: '50px', border: '0', visibility: 'hidden', pointerEvents: 'none' })
    let done = false
    const finish = (fn) => { if (done) return; done = true; clearTimeout(timer); frame.remove(); fn() }
    const timer = setTimeout(() => finish(() => reject(new Error('Layout took too long'))), 10000)
    frame.onload = () => {
      try {
        const doc = frame.contentDocument
        const go = () => {
          try {
            const blocks = measureBlocks(doc)
            const starts = paginate(blocks, box.height)
            finish(() => resolve({ starts, count: blocks.length, pages: 1 + starts.length }))
          } catch (err) { finish(() => reject(err)) }
        }
        // Pictures and fonts first, so heights are right.
        const imgs = [...doc.images].filter((i) => !i.complete)
        Promise.all([doc.fonts ? doc.fonts.ready : null, ...imgs.map((i) => new Promise((resolve) => { i.onload = i.onerror = resolve }))]).then(go, go)
      } catch (err) { finish(() => reject(err)) }
    }
    frame.srcdoc = html
    document.body.appendChild(frame)
  })
}
