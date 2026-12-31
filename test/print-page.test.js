// The page a tab is printed from (src/ui/sheet/xlsx.js, src/ui/printPage.js).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

test('a printed tab takes only known colours, alignments and borders, and loads nothing', async (t) => {
  const { build } = await import('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-print-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const out = path.join(dir, 'print.cjs')
  await build({
    stdin: { contents: "export { tabHtml } from './src/ui/sheet/xlsx.js'; export { withPolicy } from './src/ui/printPage.js'", resolveDir: path.join(__dirname, '..'), loader: 'js' },
    outfile: out, bundle: true, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'error'
  })
  globalThis.window = globalThis.window || {}
  const { tabHtml, withPolicy } = require(out)
  const cell = (row, col, display, fmt) => ({ row, col, display, input: display, kind: 'text', fmt })
  const view = (cells, more) => ({ title: 'Plan <b>', tabId: 't', tabs: [{ id: 't', name: 'One' }], cells, ...more })

  const good = tabHtml(view([cell(1, 1, 'a', { color: '#CC0000', fill: '#e8f0e0', align: 'right', valign: 'top', bt: 'medium:#0000ff', bb: 'dashed' })], { widths: { 1: 140 } }))
  for (const s of ['color:#CC0000', 'background:#e8f0e0', 'text-align:right', 'vertical-align:top', 'border-top:2px solid #0000ff', 'border-bottom:1px dashed currentColor', 'width:140px']) assert.ok(good.includes(s), s)

  const odd = 'x"><i>odd</i>'
  const bad = tabHtml(view([cell(1, 1, 'a', { color: odd, fill: odd, align: odd, valign: odd, bt: 'thin:' + odd, br: odd, bb: 'double:' + odd, bl: odd, size: odd, font: odd })], { widths: { 1: odd }, heights: { 1: odd } }))
  assert.ok(!bad.includes('odd'), bad)
  assert.ok(bad.includes('vertical-align:bottom') && bad.includes('border-top:1px solid currentColor') && bad.includes('width:100px'))

  const page = withPolicy(good)
  assert.match(page, /^<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">/)
})
