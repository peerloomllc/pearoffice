// Comments in documents (proposals/2026-12-04-document-comments.md): on
// desktop a panel on the right with the threads in text order, on phones a
// bottom sheet with one thread or the list. A thread's comments use the
// sheet's pieces (CommentPanel.jsx). Editors and the owner write; everyone
// reads; people change and delete only their own.

import React, { useEffect, useRef, useState } from 'react'
import { X, CheckCircle, ArrowCounterClockwise } from '@phosphor-icons/react'
import { Comment, Box, Person, nameOf } from '../sheet/CommentPanel.jsx'
import { guarded } from '../ErrorBoundary.jsx'

const GONE = 'The text this was about was deleted'
const short = (s, n = 120) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

// Reply, resolve and reopen under an open thread.
function Reply ({ thread, canEdit, act, autoFocus }) {
  const [text, setText] = useState('')
  if (!canEdit) return thread.resolved ? <p className='muted'>Resolved</p> : null
  const send = () => {
    if (!text.trim()) return
    act('addComment', { parent: thread.id, text })
    setText('')
  }
  return (
    <div className='doc-thread-reply'>
      {thread.resolved && <p className='muted'>Resolved</p>}
      <Box label='Reply' value={text} onChange={setText} onSend={send} autoFocus={autoFocus} />
      <div className='row end'>
        <button className='thread-resolve' onClick={() => act('resolveComment', { id: thread.id, resolved: !thread.resolved })}>{thread.resolved ? <><ArrowCounterClockwise size={16} /> Reopen</> : <><CheckCircle size={16} /> Resolve</>}</button>
        <button className='primary' disabled={!text.trim()} onClick={send}>Reply</button>
      </div>
    </div>
  )
}

function Quote ({ thread }) {
  return <p className={'doc-thread-quote' + (thread.gone ? ' gone' : '')}>{thread.gone ? GONE : short(thread.quote || '')}</p>
}

// One thread, whole: its comments and the reply box.
function Thread ({ sheetId, members, me, thread, canEdit, act, autoFocus }) {
  return (
    <>
      <Quote thread={thread} />
      <ul className='comment-list'>
        <Comment sheetId={sheetId} members={members} me={me} c={thread} canEdit={canEdit} act={act} />
        {thread.replies.map((r) => <Comment key={r.id} sheetId={sheetId} members={members} me={me} c={r} canEdit={canEdit} act={act} />)}
      </ul>
      <Reply thread={thread} canEdit={canEdit} act={act} autoFocus={autoFocus} />
    </>
  )
}

// A thread folded to a line in a list.
function Summary ({ sheetId, members, thread }) {
  const n = thread.replies.length
  return (
    <div className='comment'>
      <Person sheetId={sheetId} members={members} identity={thread.author} from={thread.from} />
      <div className='comment-body'>
        <div className='comment-head'>
          <b>{nameOf(members, thread.author, thread.from)}</b>
          <span className='muted'>{n ? n + (n === 1 ? ' reply' : ' replies') : ''}{thread.resolved ? (n ? ', ' : '') + 'resolved' : ''}</span>
        </div>
        <p className='comment-text'>{thread.deleted ? 'Comment deleted' : short(thread.text, 200)}</p>
      </div>
    </div>
  )
}

// The box for a new thread on the selected text.
function Draft ({ onSend, onCancel }) {
  const [text, setText] = useState('')
  return (
    <div className='doc-thread draft'>
      <Box label='Add a comment' value={text} onChange={setText} onSend={() => text.trim() && onSend(text)} autoFocus />
      <div className='row end'>
        <button onClick={onCancel}>Cancel</button>
        <button className='primary' disabled={!text.trim()} onClick={() => onSend(text)}>Comment</button>
      </div>
    </div>
  )
}

function ShowResolved ({ on, set }) {
  return <label className='check doc-show-resolved'><input type='checkbox' checked={on} onChange={(e) => set(e.target.checked)} /> Show resolved</label>
}

// Desktop: the panel beside the page.
export const CommentsPanel = guarded(function CommentsPanel ({ sheetId, members, threads, selected, draft, canEdit, act, showResolved, setShowResolved, onSelect, onDraftSend, onDraftCancel, onClose }) {
  const me = (members.find((m) => m.isMe) || {}).identity
  const shown = threads.filter((t) => showResolved || !t.resolved)
  const listRef = useRef(null)
  useEffect(() => {
    const el = selected && listRef.current && listRef.current.querySelector('[data-thread="' + selected + '"]')
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' })
  }, [selected])
  return (
    <aside className='doc-comments' aria-label='Comments'>
      <header>
        <h2>Comments</h2>
        <button className='close' aria-label='Close the comments' title='Close' onClick={onClose}><X size={16} /></button>
      </header>
      <ShowResolved on={showResolved} set={setShowResolved} />
      <div className='doc-comments-list' ref={listRef}>
        {draft && <Draft onSend={onDraftSend} onCancel={onDraftCancel} />}
        {!shown.length && !draft && <p className='muted doc-comments-empty'>{threads.length ? 'No open comments.' : canEdit ? 'Select some text and press Comment to start a thread.' : 'No comments.'}</p>}
        {shown.map((t) => (
          <section
            key={t.id}
            data-thread={t.id}
            className={'doc-thread' + (t.id === selected ? ' on' : '') + (t.resolved ? ' resolved' : '')}
            onClick={(e) => { if (t.id !== selected && !e.target.closest('button, textarea')) onSelect(t) }}
          >
            {t.id === selected
              ? <Thread sheetId={sheetId} members={members} me={me} thread={t} canEdit={canEdit} act={act} />
              : <><Quote thread={t} /><Summary sheetId={sheetId} members={members} thread={t} /></>}
          </section>
        ))}
      </div>
    </aside>
  )
})

// Phones: a bottom sheet with one thread, the list or a new comment.
export const CommentsSheet = guarded(function CommentsSheet ({ sheetId, members, threads, thread, draft, canEdit, act, showResolved, setShowResolved, onSelect, onDraftSend, onDraftCancel, onClose }) {
  const me = (members.find((m) => m.isMe) || {}).identity
  const shown = threads.filter((t) => showResolved || !t.resolved)
  const close = draft ? onDraftCancel : onClose
  return (
    <div className='panel-backdrop' onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <section className='panel comments-panel doc-comments-sheet' role='dialog' aria-label='Comments'>
        <header>
          <h2>{draft ? 'New comment' : thread ? 'Comment' : 'Comments'}</h2>
          <button className='close' aria-label='Close' onClick={close}><X size={18} /></button>
        </header>
        {draft
          ? <Draft onSend={onDraftSend} onCancel={onDraftCancel} />
          : thread
            ? <Thread sheetId={sheetId} members={members} me={me} thread={thread} canEdit={canEdit} act={act} />
            : (
              <>
                <ShowResolved on={showResolved} set={setShowResolved} />
                {!shown.length && <p className='muted'>No open comments.</p>}
                <ul className='comment-list'>
                  {shown.map((t) => (
                    <li key={t.id} className='doc-thread pick' data-thread={t.id} role='button' tabIndex={0} onClick={() => onSelect(t)} onKeyDown={(e) => { if (e.key === 'Enter') onSelect(t) }}>
                      <Quote thread={t} />
                      <Summary sheetId={sheetId} members={members} thread={t} />
                    </li>
                  ))}
                </ul>
              </>
              )}
      </section>
    </div>
  )
})
