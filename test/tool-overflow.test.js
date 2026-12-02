// Phone toolbars (src/ui/fades.js, used by toolOverflow.jsx): the fade's scroll watch goes on
// once. It used to go on again with every scroll, each one adding more, until
// the page froze on the iPhone (2026-12-02).

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { Window } = require('happy-dom')

globalThis.window = new Window()
globalThis.document = window.document

test('the phone toolbar watches its scrolling once, however often it scrolls', async () => {
  const { fades } = await import(path.join(__dirname, '..', 'src', 'ui', 'fades.js'))
  const bar = document.createElement('div')
  document.body.append(bar)
  let added = 0
  const add = bar.addEventListener.bind(bar)
  bar.addEventListener = (type, fn, opts) => { if (type === 'scroll') added++; return add(type, fn, opts) }
  fades(bar)
  fades(bar)
  for (let i = 0; i < 5; i++) bar.dispatchEvent(new window.Event('scroll'))
  assert.equal(added, 1)
})
