// Smoke test part "doc-comments": comments in a document
// (proposals/2026-12-04-document-comments.md). A comment from the toolbar on
// selected words, the move to schema version 7, a reply, editing your own,
// a second thread on the same words with Ctrl+Alt+M, a click on highlighted
// text opening its thread, the right-click menu's Comment, resolving, the
// More menu's count, Show resolved and Reopen, a thread whose text was
// deleted, the .docx round trip (real comments out, "from the file" back in)
// and reopening. Then a document this build may only read (made by a newer
// version, opened read-only as a viewer's is): its comments show and there
// is no way to comment or reply.
// PEAROFFICE_SMOKE_DOC_COMMENTS_SHOT=<png> saves the page with the panel.

const path = require('node:path')

module.exports = async function docComments (t) {
  const { wc, js, step, waitFor, type, more, waitFile, downloads, result, sleep, shot } = t
  const ED = "document.querySelector('.doc-body').editor"
  // Select `text` in the document, which may run across text nodes. TipTap
  // focuses on the next frame, so wait for it before moving on.
  const select = async (text) => {
    await selectNow(text)
    await waitFor('editor focus', "document.activeElement === document.querySelector('.doc-body')")
    await sleep(150)
  }
  const selectNow = (text) => js(`(() => {
    const ed = ${ED}
    let all = ''
    const at = []
    ed.state.doc.descendants((node, pos) => { if (node.isText) for (let i = 0; i < node.text.length; i++) { all += node.text[i]; at.push(pos + i) } })
    const i = all.indexOf(${JSON.stringify(text)})
    ed.chain().focus().setTextSelection({ from: at[i], to: at[i + ${text.length} - 1] + 1 }).run()
    return at[i]
  })()`)
  // Thread ids marking each text node: "text=id,id|...".
  const marks = `(() => { const out = []; ${ED}.state.doc.descendants((n) => { if (n.isText) { const ids = n.marks.filter((m) => m.type.name === 'comment').map((m) => m.attrs.thread); if (ids.length) out.push(n.text + '=' + ids.length) } }); return out.join('|') })()`
  const threads = "[...document.querySelectorAll('.doc-comments .doc-thread:not(.draft)')]"
  const threadTexts = `${threads}.map((t) => t.querySelector('.comment-text') ? t.querySelector('.comment-text').textContent : '').join('|')`
  const send = async (label) => {
    await waitFor('button ' + label, `[...document.querySelectorAll('.doc-comments button.primary')].some((b) => b.textContent === ${JSON.stringify(label)} && !b.disabled)`)
    await js(`[...document.querySelectorAll('.doc-comments button.primary')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`)
  }
  const focusBox = (label) => js(`(() => { const b = document.querySelector('.doc-comments textarea[aria-label=${JSON.stringify(label)}]'); b.focus(); return document.activeElement === b })()`)
  const version = (id) => js(`window.pearoffice.call('doc:state', { sheetId: ${JSON.stringify(id)}, withState: false }).then((r) => r.version)`)

  await js("document.querySelector('.sidebar .new-sheet').click()")
  await waitFor('kind choices', "!!document.querySelector('.kind-choice.kind-doc:not(:disabled)')")
  await js("document.querySelector('.kind-choice.kind-doc').click()")
  await waitFor('doc editor', "!!document.querySelector('.doc-body[contenteditable=\"true\"]')")
  await js("document.querySelector('.doc-body').focus()")
  const id = await js("window.pearoffice.call('sheet:list', {}).then((l) => l.find((x) => x.kind === 'doc').sheetId)")
  await type('The quick brown fox jumps over the lazy dog.', 10)
  await waitFor('typed', `${ED}.state.doc.textContent === 'The quick brown fox jumps over the lazy dog.'`)

  // Comment from the toolbar.
  await select('quick brown')
  await waitFor('comment button on', "!document.querySelector('.doc-tools .comment-button').disabled")
  await js("document.querySelector('.doc-tools .comment-button').click()")
  await waitFor('draft box', "document.activeElement === document.querySelector('.doc-comments .draft textarea')")
  await waitFor('draft highlight', "(document.querySelector('.doc-body .doc-comment.draft') || {}).textContent === 'quick brown'")
  await type('Which fox?', 10)
  await send('Comment')
  await waitFor('thread listed', `${threadTexts} === 'Which fox?'`)
  await waitFor('text marked', `${marks} === 'quick brown=1'`)
  await waitFor('highlight', "(document.querySelector('.doc-body .doc-comment.on') || {}).textContent === 'quick brown'")
  await waitFor('version 7', `window.pearoffice.call('doc:state', { sheetId: ${JSON.stringify(id)}, withState: false }).then((r) => r.version === 7)`)
  result.toolbar = true
  step('comment from the toolbar, version 7')

  // Reply, then edit your own comment.
  if (!(await focusBox('Reply'))) throw new Error('no reply box')
  await type('The red one.', 10)
  await send('Reply')
  await waitFor('reply', `${threads}[0].querySelectorAll('.comment').length === 2 && ${threads}[0].textContent.includes('The red one.')`)
  await js(`${threads}[0].querySelector('button[aria-label="Edit comment"]').click()`)
  await waitFor('edit box', "document.activeElement === document.querySelector('.doc-comments textarea[aria-label=\"Edit comment\"]')")
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'End' })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'End' })
  await type(' The one in front.', 10)
  await js("[...document.querySelectorAll('.doc-comments button')].find((b) => b.textContent === 'Save').click()")
  await waitFor('edited', `${threads}[0].querySelector('.comment-text').textContent === 'Which fox? The one in front.' && ${threads}[0].textContent.includes('(edited)')`)
  result.replyEdit = true
  step('reply and edit')

  // A second thread on the same words with Ctrl+Alt+M (Word's key).
  await select('brown fox')
  const mod = process.platform === 'darwin' ? ['meta', 'alt'] : ['control', 'alt']
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'M', modifiers: mod })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'M', modifiers: mod })
  await waitFor('draft from the key', "document.activeElement === document.querySelector('.doc-comments .draft textarea')")
  await type('Brown or red?', 10)
  await send('Comment')
  await waitFor('two threads', `${threads}.length === 2`)
  await waitFor('overlap', `${marks} === 'quick =1|brown=2| fox=1'`, 5000).catch(async (err) => { throw new Error(err.message + ': ' + await js(marks)) })
  // In text order: "quick brown" starts first.
  await waitFor('text order', `${threads}.map((t) => t.querySelector('.doc-thread-quote').textContent).join('|') === 'quick brown|brown fox'`)
  result.overlap = true
  step('two threads on the same words')

  // A click on "quick" opens the first thread.
  const rect = await js("(() => { const el = [...document.querySelectorAll('.doc-body .doc-comment')].find((e) => e.textContent === 'quick ' || e.textContent.startsWith('quick')); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + 4), y: Math.round(r.top + r.height / 2) } })()")
  wc.sendInputEvent({ type: 'mouseDown', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  await waitFor('first thread open', `${threads}[0].classList.contains('on') && !${threads}[1].classList.contains('on')`)
  result.click = true
  step('click on highlighted text')

  // The right-click menu's Comment on "lazy dog".
  await select('lazy dog')
  await js(`(() => {
    const ed = ${ED}
    const c = ed.view.coordsAtPos(ed.state.selection.from + 2)
    document.querySelector('.doc-page').dispatchEvent(new MouseEvent('contextmenu', { clientX: c.left, clientY: c.top + 2, bubbles: true, cancelable: true }))
  })()`)
  await waitFor('text menu', "[...document.querySelectorAll('.menu li')].some((l) => l.textContent === 'Comment')")
  await js("[...document.querySelectorAll('.menu li')].find((l) => l.textContent === 'Comment').click()")
  await waitFor('draft from the menu', "document.activeElement === document.querySelector('.doc-comments .draft textarea')")
  await type('Lazy?', 10)
  await send('Comment')
  await waitFor('three threads', `${threads}.length === 3`)
  result.contextMenu = true
  step('right-click Comment')

  // Resolve "Lazy?": it leaves the list, the More menu counts two open,
  // Show resolved brings it back with Reopen.
  await waitFor('lazy selected', `${threads}[2].classList.contains('on')`)
  await js(`${threads}[2].querySelector('.thread-resolve').click()`)
  await waitFor('resolved hidden', `${threads}.length === 2`)
  await waitFor('no highlight on resolved', "![...document.querySelectorAll('.doc-body .doc-comment')].some((e) => e.textContent.includes('lazy'))")
  await more('Comments (2 open)')
  await js("document.querySelector('.doc-show-resolved input').click()")
  await waitFor('resolved shown', `${threads}.length === 3 && ${threads}[2].classList.contains('resolved')`)
  await js(`${threads}[2].click()`)
  await waitFor('reopen button', `${threads}[2].querySelector('.thread-resolve').textContent.includes('Reopen')`)
  await js(`${threads}[2].querySelector('.thread-resolve').click()`)
  await waitFor('reopened', `!${threads}[2].classList.contains('resolved')`)
  await js(`${threads}[2].querySelector('.thread-resolve').click()`)
  await waitFor('resolved again', `${threads}[2].classList.contains('resolved')`)
  await js("document.querySelector('.doc-show-resolved input').click()")
  await waitFor('resolved hidden again', `${threads}.length === 2`)
  result.resolve = true
  step('resolve, Show resolved, reopen')

  // Delete "jumps over" with a thread on it: the thread stays, saying so.
  await select('jumps')
  await js("document.querySelector('.doc-tools .comment-button').click()")
  await waitFor('draft', "document.activeElement === document.querySelector('.doc-comments .draft textarea')")
  await type('Better verb?', 10)
  await send('Comment')
  await waitFor('a third open thread', `${threads}.length === 3`)
  await select('jumps ')
  await js(`${ED}.commands.deleteSelection()`)
  await waitFor('gone text', `${threads}.some((t) => t.querySelector('.doc-thread-quote.gone') && t.querySelector('.doc-thread-quote').textContent === 'The text this was about was deleted')`)
  result.gone = true
  step('a thread whose text was deleted')
  await shot('PEAROFFICE_SMOKE_DOC_COMMENTS_SHOT', 300)

  // Word: real comments with the reply and the done state, and back in.
  await sleep(500) // the last edits reach the worklet
  await more('Word (.docx)')
  const docx = await waitFile(path.join(downloads, 'Untitled document.docx'))
  if (!docx.length) throw new Error('empty .docx')
  let comments = ''
  let extended = ''
  try {
    const fflate = require('fflate')
    const zip = fflate.unzipSync(new Uint8Array(docx))
    comments = fflate.strFromU8(zip['word/comments.xml'] || new Uint8Array())
    extended = fflate.strFromU8(zip['word/commentsExtended.xml'] || new Uint8Array())
  } catch {}
  if (comments && !(comments.includes('Which fox? The one in front.') && comments.includes('The red one.') && comments.includes('Brown or red?') && comments.includes('Lazy?') && comments.includes('Better verb?') && /w15:done="1"/.test(extended))) throw new Error('docx comments: ' + comments.slice(0, 300))
  await js(`(() => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(docx.toString('base64'))}), (c) => c.charCodeAt(0))
    const dt = new DataTransfer()
    dt.items.add(new File([bytes], 'From Word.docx'))
    const input = document.querySelector('.import input[type=file]')
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await waitFor('docx open', "document.querySelector('.toolbar .title').value === 'From Word'")
  await waitFor('docx threads', `${threads}.length === 3 && ${threads}.every((t) => t.textContent.includes(', from the file'))`)
  await waitFor('docx marks', `${marks}.includes('quick =1') && ${marks}.includes('brown=2')`)
  const imported = await js("window.pearoffice.call('sheet:list', {}).then((l) => l.find((x) => x.title === 'From Word').sheetId)")
  if ((await version(imported)) !== 7) throw new Error('imported version ' + await version(imported))
  await more('Comments (3 open)')
  await js("document.querySelector('.doc-show-resolved input').click()")
  await waitFor('resolved came back', `${threads}.length === 4 && ${threads}.filter((t) => t.classList.contains('resolved')).length === 1`)
  result.docx = true
  step('.docx round trip')

  // Reopening the first document: its threads and marks are still there.
  await js("document.querySelector('.sheet-link.all-files').click()")
  await js("[...document.querySelectorAll('.file-card')].find((c) => c.querySelector('.file-title').textContent === 'Untitled document').click()")
  await waitFor('reopened', "document.querySelector('.toolbar .title').value === 'Untitled document'")
  await waitFor('threads after reopening', `${threads}.length === 3 && ${marks} === 'quick =1|brown=2| fox=1|lazy dog=1'`, 10000).catch(async (err) => { throw new Error(err.message + ': ' + await js(marks)) })
  result.reopen = true
  step('reopening')

  // A document this build may only read: made from this editor's own Yjs
  // classes (the page does not expose Yjs), at schema version 99.
  const update = await js(`(() => {
    const ed = ${ED}
    const live = ed.state.plugins.find((p) => p.key.startsWith('y-sync')).getState(ed.state).doc
    const para = live.getXmlFragment('body').get(0)
    const D = live.constructor
    const d = new D()
    // Its meta wins over the one doc:import's new document starts with
    // (concurrent map entries go to the higher client id).
    d.clientID = 4294967294
    let out = null
    d.on('update', (u) => { out = u })
    d.transact(() => {
      const meta = d.getMap('meta')
      meta.set('title', 'Read only'); meta.set('kind', 'doc'); meta.set('version', 99)
      const p = new para.constructor('paragraph')
      const text = new (para.get(0).constructor)()
      d.getXmlFragment('body').insert(0, [p])
      p.insert(0, [text])
      text.insert(0, 'Only', { 'comment--Smoke123': { thread: 'r1' } })
      text.insert(4, ' to read', {})
      d.getMap('comments').set('r1', { parent: null, author: null, from: 'Alex', text: 'A note to read', at: 1 })
    })
    let s = ''
    for (const b of out) s += String.fromCharCode(b)
    return btoa(s)
  })()`)
  const { sheetId: ro } = await js(`window.pearoffice.call('doc:import', { title: 'Read only', update: ${JSON.stringify(update)} })`)
  await js("document.querySelector('.sheet-link.all-files').click()")
  await waitFor('read-only card', "[...document.querySelectorAll('.file-card')].some((c) => c.querySelector('.file-title').textContent === 'Read only')")
  await js("[...document.querySelectorAll('.file-card')].find((c) => c.querySelector('.file-title').textContent === 'Read only').click()")
  await waitFor('read-only open', "document.querySelector('.toolbar .title').value === 'Read only' && !!document.querySelector('.doc-body[contenteditable=\"false\"]')")
  await waitFor('its comment shows', `${threads}.length === 1 && ${threads}[0].textContent.includes('A note to read') && ${threads}[0].textContent.includes('Alex, from the file')`)
  await js(`${threads}[0].click()`)
  await waitFor('thread open', `${threads}[0].classList.contains('on')`)
  const cannot = await js(`(() => {
    const tools = document.querySelector('.doc-tools')
    return { toolbar: !!tools.hidden, reply: !document.querySelector('.doc-comments textarea'), resolve: !document.querySelector('.doc-comments .thread-resolve'), edit: !document.querySelector('.doc-comments button[aria-label="Edit comment"]') }
  })()`)
  // Neither the key nor the right-click menu starts a comment.
  await selectNow('Only') // a read-only editor does not take focus
  await sleep(150)
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'M', modifiers: mod })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'M', modifiers: mod })
  await sleep(300)
  await js(`(() => {
    const ed = ${ED}
    const c = ed.view.coordsAtPos(ed.state.selection.from + 1)
    document.querySelector('.doc-page').dispatchEvent(new MouseEvent('contextmenu', { clientX: c.left, clientY: c.top + 2, bubbles: true, cancelable: true }))
  })()`)
  await sleep(200)
  cannot.noDraft = !(await js("!!document.querySelector('.doc-comments .draft')"))
  cannot.noMenuComment = !(await js("[...document.querySelectorAll('.menu li')].some((l) => l.textContent === 'Comment')"))
  if (Object.values(cannot).some((x) => !x)) throw new Error('read-only document offers commenting: ' + JSON.stringify(cannot))
  const still = await js(`window.pearoffice.call('doc:state', { sheetId: ${JSON.stringify(ro)}, withState: false }).then((r) => r.newer)`)
  if (!still) throw new Error('not read-only')
  result.readOnly = true
  step('a document this build may only read')
  return true
}
