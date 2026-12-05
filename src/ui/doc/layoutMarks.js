// Show formatting marks and Show page breaks in the editor
// (proposals/2026-12-04-document-page-layout.md). Both are ProseMirror
// decorations, so nothing is added to the document and nothing is copied,
// exported or selected: ¶ at the end of each paragraph, ↵ at a line break
// and → on a tab, and a dashed "Page 2", "Page 3" line before the block
// each exported page starts with (worked out in pageLayout.js).

import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export const layoutKey = new PluginKey('layoutMarks')

function mark (text, className) {
  return () => {
    const el = document.createElement('span')
    el.className = 'fm ' + className
    el.setAttribute('aria-hidden', 'true')
    el.textContent = text
    return el
  }
}

function pageLine (page) {
  return () => {
    const el = document.createElement('div')
    el.className = 'doc-page-line'
    el.setAttribute('data-page', String(page))
    el.setAttribute('aria-hidden', 'true')
    el.setAttribute('contenteditable', 'false')
    const label = document.createElement('span')
    label.textContent = 'Page ' + page
    el.appendChild(label)
    return el
  }
}

function build (doc, marks, pages) {
  const out = []
  if (marks) {
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true
      node.forEach((child, offset) => {
        const at = pos + 1 + offset
        if (child.type.name === 'hardBreak') out.push(Decoration.widget(at, mark('↵', 'fm-break'), { side: -1, key: 'br', marks: [], ignoreSelection: true }))
        else if (child.isText) {
          for (let i = child.text.indexOf('\t'); i >= 0; i = child.text.indexOf('\t', i + 1)) out.push(Decoration.inline(at + i, at + i + 1, { class: 'fm-tab' }))
        }
      })
      out.push(Decoration.widget(pos + node.nodeSize - 1, mark('¶', 'fm-para'), { side: 1, key: 'para', marks: [], ignoreSelection: true }))
      return false
    })
  }
  for (const p of pages) {
    if (p.pos >= 0 && p.pos <= doc.content.size) out.push(Decoration.widget(p.pos, pageLine(p.page), { side: -1, key: 'page' + p.page, ignoreSelection: true }))
  }
  return DecorationSet.create(doc, out)
}

// Set { marks } and or { pages: [{ pos, page }] } with a transaction's meta
// under layoutKey.
export const LayoutMarks = Extension.create({
  name: 'layoutMarks',

  addProseMirrorPlugins () {
    return [new Plugin({
      key: layoutKey,
      state: {
        init: () => ({ marks: false, pages: [], deco: DecorationSet.empty }),
        apply (tr, prev, _old, state) {
          const meta = tr.getMeta(layoutKey)
          if (!meta && !tr.docChanged) return prev
          const marks = meta && 'marks' in meta ? !!meta.marks : prev.marks
          // Until the layout runs again, the lines stay with their blocks.
          const pages = meta && meta.pages ? meta.pages : prev.pages.map((p) => ({ ...p, pos: tr.mapping.map(p.pos, -1) }))
          if (!marks && !pages.length) return { marks, pages, deco: DecorationSet.empty }
          if (!meta && !marks) return { marks, pages, deco: prev.deco.map(tr.mapping, tr.doc) }
          return { marks, pages, deco: build(state.doc, marks, pages) }
        }
      },
      props: {
        decorations: (state) => layoutKey.getState(state).deco
      }
    })]
  }
})

// The position before each top-level block, by index.
export function blockPositions (doc) {
  const out = []
  doc.forEach((_node, offset) => out.push(offset))
  return out
}
