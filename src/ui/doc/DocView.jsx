import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { popAt } from '../prefs.js'
import { clipboardPictureFile, looksLikePicture, pastedPictures } from '../clipboardPicture.js'
import * as Y from 'yjs'
import { useEditor, useEditorState, EditorContent } from '@tiptap/react'
import Collaboration from '@tiptap/extension-collaboration'
import Typography from '@tiptap/extension-typography'
import Placeholder from '@tiptap/extension-placeholder'
import { CharacterCount } from '@tiptap/extensions'
import { Extension } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { DOMParser as PMDOMParser } from '@tiptap/pm/model'
import { yCursorPlugin, ySyncPluginKey, absolutePositionToRelativePosition } from '@tiptap/y-tiptap'
import { call, on } from '../bridge.js'
import { useEngineRuns, useResend } from '../EngineStopped.jsx'
import { useOnScreen } from '../tabs.jsx'
import { FileBar, useMembers } from '../FileBar.jsx'
import { colourFor } from '../Avatar.jsx'
import { readPref, writePref } from '../prefs.js'
import { isMobile } from '../sheet/xlsx.js'
import { fontsIn } from '../../shared/fonts.js'
import { useDocFonts, useFileFonts, embedFonts } from '../fileFonts.js'
import { FontSelect, FontPanel } from '../FontSelect.jsx'
import { exportDocument, tidyPaste, markdownPaste, docToJson, toHtml } from './docFiles.js'
import { LayoutMarks, layoutKey, blockPositions } from './layoutMarks.js'
import { PAGE_SIZES, okPageSize, defaultPageSize, measurePages } from './pageLayout.js'
import { usePrintKey } from '../printKey.js'
import { usePearLinks, pearLink, fileLink, folderLink, pearcalLabel } from '../pearLinks.js'
import { AtMenu, atItems } from '../sheet/chips.jsx'
import { History } from '../History.jsx'
import { ChipView, ChipContext, atTrigger, chipFor, addsChip } from './ChipView.jsx'
import { DropdownView, DropdownContext, useLists, insertDropdown, addsDropdown, ListPanel, ChoicePill } from './DropdownView.jsx'
import { newList } from './lists.js'
import { okLink } from '../../shared/links.js'
import { untitled } from '../Files.jsx'
import { useToolOverflow } from '../toolOverflow.jsx'
import { Outline } from './Outline.jsx'
import { documentExtensions, FindReplace, findKey, changeCaseCommand, LINE_HEIGHTS, SIZES, CHIPS_VERSION, DROPDOWNS_VERSION, PICTURE_GROUPS_VERSION, PAGE_BREAKS_VERSION, addsPageBreak, COLUMNS_VERSION, addsColumns, columnsAt } from './extensions.js'
import { PictureGroupView, addsPictureGroup, deletePicture, fileDragOver, fileDragEnd, fileDropTarget, dropNewPicture } from './pictureDrag.js'
import { cropStyle } from './pictureGroup.js'
import { CommentMark, commentKey, threadRanges, inTextOrder, threadsAt, markThread, unmarkThread } from './commentMarks.js'
import { CommentsPanel, CommentsSheet } from './DocComments.jsx'
import { threadsIn } from '../../shared/comments.js'
import { shownText, NOT_HERE } from '../../shared/text.js'
import { Menu } from '../Menu.jsx'
import { PictureView, pictureCache, preparePicture, isPicture, toB64, fromB64, noteCopied, pictureClipboard, foreignPictures, adoptPictures } from './pictures.js'
import {
  ArrowCounterClockwise, ArrowClockwise, TextB, TextItalic, TextUnderline, TextStrikethrough, TextAUnderline, Highlighter,
  TextSuperscript, TextSubscript, TextAlignLeft, TextAlignCenter, TextAlignRight, TextAlignJustify, ArrowsDownUp,
  ListBullets, ListNumbers, ListChecks, TextOutdent, TextIndent, LinkSimple, Quotes, CodeBlock, Minus, Table,
  TextAa, Eraser, MagnifyingGlass, CaretUp, CaretDown, X, Check, TreeView, Image as ImageIcon, Images, FileImage, Trash,
  ArrowSquareOut, Copy, PencilSimple, CaretCircleDown, Plus, FileDashed, ChatCircleText, Columns as ColumnsIcon
} from '@phosphor-icons/react'

// The document editor (proposals/2026-10-06-documents.md). It keeps its own
// copy of the document's Yjs doc: loaded whole with doc:state, its own edits
// sent to the worklet with doc:update (a few at a time), everyone else's
// applied from doc:updated. Undo is the editor's own and only undoes this
// person's edits.

export const COLOURS = ['#1f2420', '#b3261e', '#c2410c', '#a16207', '#15803d', '#0e7490', '#1d4ed8', '#7e22ce']
export const HIGHLIGHTS = ['#fef08a', '#fed7aa', '#fecaca', '#bbf7d0', '#a5f3fc', '#bfdbfe', '#ddd6fe', '#e5e7eb']
const DEFAULT_SIZE = '11'
const FONTS = [['', 'Sans'], ['serif', 'Serif'], ['monospace', 'Mono']]
const STYLES = [['normal', 'Normal text'], ['title', 'Title'], ['subtitle', 'Subtitle'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3']]
export const ALIGNS = [['left', 'Align left', TextAlignLeft], ['center', 'Centre', TextAlignCenter], ['right', 'Align right', TextAlignRight], ['justify', 'Justify', TextAlignJustify]]
const SEND_MS = 300
const RETRY_MS = 1000 // a refused edit is sent again
const CURSOR_MS = 150
const TOAST_MS = 5000
const OUTLINE_PREF = 'pearoffice:docOutline'
// Show page breaks and Show formatting marks, this device's own
// (proposals/2026-12-04-document-page-layout.md).
const PAGES_PREF = 'pearoffice:docPageBreaks'
const MARKS_PREF = 'pearoffice:docMarks'
const LAYOUT_MS = 500 // page breaks are worked out again this long after edits stop

// The document's comment threads (proposals/2026-12-04-document-comments.md),
// read from the editor's copy, unsorted.
function useThreads (ydoc) {
  const [threads, setThreads] = useState([])
  useEffect(() => {
    const map = ydoc.getMap('comments')
    const read = () => setThreads(threadsIn(map))
    read()
    map.observe(read)
    return () => map.unobserve(read)
  }, [ydoc])
  return threads
}

// An on or off preference kept on this device, the same in every open view.
function useFlag (key) {
  const [on, setOn] = useState(() => readPref(key) === '1')
  useEffect(() => {
    const changed = (e) => { if (e.detail && e.detail.key === key) setOn(e.detail.value === '1') }
    window.addEventListener('pearoffice:pref', changed)
    return () => window.removeEventListener('pearoffice:pref', changed)
  }, [key])
  return [on, (v) => writePref(key, v ? '1' : '0')]
}

export function DocView ({ sheetId, files = [], folders = [], onOpenFile, onOpenFolder, onTitleChange, onError, onGone }) {
  const ydoc = useMemo(() => new Y.Doc(), [sheetId])
  useEffect(() => () => ydoc.destroy(), [ydoc])
  // Pictures fetched for this document, kept while it is open.
  const pictures = useMemo(() => pictureCache(async (a) => fromB64((await call('doc:picture', { sheetId, ref: a.ref, hash: a.hash })).data)), [sheetId])
  useEffect(() => () => pictures.clear(), [pictures])
  const [info, setInfo] = useState(null) // doc:state without the state
  const [title, setTitle] = useState('')
  const [arrived, setArrived] = useState(false) // the content is here
  const [finding, setFinding] = useState(false)
  const [history, setHistory] = useState(false) // version history open (History.jsx)
  const [restored, setRestored] = useState(null)
  const [pageSize, setPageSize] = useState(null) // the document's own, or null for this device's default
  const [showPages, setShowPages] = useFlag(PAGES_PREF)
  const [showMarks, setShowMarks] = useFlag(MARKS_PREF)
  const members = useMembers(sheetId)
  const phone = isMobile()
  const threads = useThreads(ydoc)
  // The comments panel on desktop: 'auto' shows it while there are open
  // threads, true keeps it, false (closed) hides it. On phones the list of
  // threads is a sheet opened from the More menu.
  const [commentsPanel, setCommentsPanel] = useState('auto')
  const [commentsList, setCommentsList] = useState(false)
  const openThreads = threads.filter((t) => !t.resolved).length
  const fonts = useDocFonts(ydoc)
  const fontsLoaded = useFileFonts(sheetId, fonts)
  usePrintKey(() => exportDocument(ydoc, title, 'print', sheetId).catch((err) => onError(err.message)))
  // The outline is remembered on desktop; on a phone it is a sheet opened
  // when wanted.
  const [outline, setOutline] = useState(() => !phone && readPref(OUTLINE_PREF) === '1')
  const toggleOutline = () => {
    if (!phone) writePref(OUTLINE_PREF, outline ? '0' : '1')
    setOutline(!outline)
  }
  const editorRef = useRef(null)
  const errorRef = useRef(onError)
  errorRef.current = onError
  const goneRef = useRef(onGone)
  goneRef.current = onGone

  // Title and "has it arrived" come from the copy itself.
  useEffect(() => {
    const meta = ydoc.getMap('meta')
    const read = () => { setTitle(shownText(meta.get('title'))); setArrived(meta.has('kind')); setPageSize(okPageSize(meta.get('pageSize'))) }
    read()
    meta.observe(read)
    return () => meta.unobserve(read)
  }, [ydoc])

  const loadInfo = useCallback(async (withState) => {
    try {
      const s = await call('doc:state', { sheetId, withState })
      if (s.state) Y.applyUpdate(ydoc, fromB64(s.state), 'remote')
      delete s.state
      setInfo(s)
    } catch (err) {
      // The document left this device (removed, deleted, moved): go back.
      if (err.message.includes(NOT_HERE)) { goneRef.current(); return }
      errorRef.current(err.message)
    }
  }, [sheetId, ydoc])

  // Listen before loading, so nothing falls between the two.
  useEffect(() => {
    const off = on('doc:updated', (d) => {
      if (d.sheetId !== sheetId) return
      try { Y.applyUpdate(ydoc, fromB64(d.update), 'remote') } catch {}
    })
    loadInfo(true)
    return off
  }, [sheetId, ydoc, loadInfo])
  useEffect(() => on('sheet:members', (d) => { if (d.sheetId === sheetId) loadInfo(false) }), [sheetId, loadInfo])
  useEffect(() => on('sheet:moved', (d) => { if (d.from === sheetId) loadInfo(false) }), [sheetId, loadInfo])

  const hasEditRole = !!info && (info.myRole === 'owner' || info.myRole === 'editor')
  const canEdit = hasEditRole && info.writable && !info.newer && !info.frozen

  // Content for a just-joined document arrives over the network, and edit
  // access can trail the role by a few seconds; check until both are in.
  useEffect(() => {
    if (!info || (arrived && !(hasEditRole && !info.writable))) return
    const t = setInterval(() => loadInfo(!arrived), 1000)
    return () => clearInterval(t)
  }, [info, arrived, hasEditRole, loadInfo])

  // On screen: the worklet looks again for the document's other devices
  // while nobody is connected (src/worklet/rediscover.js).
  const runs = useEngineRuns()
  const onScreen = useOnScreen() // the page is visible and this file's tab is shown (tabs.jsx)
  useEffect(() => {
    call('file:visible', { sheetId, visible: onScreen }).catch(() => {})
    return () => { call('file:visible', { sheetId, visible: false }).catch(() => {}) }
  }, [sheetId, onScreen, runs])

  // Who else has this document open, and their text cursor
  // (proposals/2026-10-06-documents.md, Presence). As in a sheet, Settings can
  // turn this off; then this device sends nothing and sees nobody.
  const [present, setPresent] = useState([])
  const [sharePresence, setSharePresence] = useState(() => readPref('pearoffice:presence') !== '0')
  useEffect(() => {
    const pref = (e) => { if (e.detail && e.detail.key === 'pearoffice:presence') setSharePresence(e.detail.value !== '0') }
    window.addEventListener('pearoffice:pref', pref)
    return () => window.removeEventListener('pearoffice:pref', pref)
  }, [])
  const cursorRef = useRef(null)
  const sentRef = useRef('')
  useEffect(() => {
    setPresent([])
    call('sheet:present', { sheetId }).then((d) => setPresent(d.people)).catch(() => {})
    const off = on('sheet:presence', (d) => { if (d.sheetId === sheetId) setPresent(d.people) })
    return () => {
      off()
      sentRef.current = ''
      cursorRef.current = null
      call('sheet:presence', { sheetId, open: false }).catch(() => {})
    }
  }, [sheetId, runs])
  // Sent when it differs from the last one sent; the worklet sends at most
  // four a second.
  const sendPresence = useCallback(() => {
    const msg = sharePresence && onScreen ? { open: true, cursor: cursorRef.current } : { open: false }
    const key = JSON.stringify(msg)
    if (key === sentRef.current) return
    sentRef.current = key
    call('sheet:presence', { sheetId, ...msg }).catch(() => {})
  }, [sheetId, sharePresence, onScreen])
  useEffect(() => { sendPresence() }, [sendPresence, runs])
  const sendRef = useRef(sendPresence)
  sendRef.current = sendPresence
  const cursorTimer = useRef(null)
  useEffect(() => () => clearTimeout(cursorTimer.current), [])
  const onCursor = useCallback((cursor) => {
    cursorRef.current = cursor
    if (!cursorTimer.current) cursorTimer.current = setTimeout(() => { cursorTimer.current = null; sendRef.current() }, CURSOR_MS)
  }, [])

  // This person's edits go to the worklet a few at a time, and at once when
  // the editor loses focus, the app is hidden or the document closes.
  const canEditRef = useRef(false)
  canEditRef.current = canEdit
  const flushRef = useRef(() => {})
  useEffect(() => {
    let pending = []
    let timer = null
    let refused = 0 // times in a row
    let closed = false
    let sending = Promise.resolve()
    const flush = () => {
      clearTimeout(timer)
      timer = null
      sending = sending.then(async () => {
        if (!pending.length || !canEditRef.current) return
        const update = pending.length === 1 ? pending[0] : Y.mergeUpdates(pending)
        pending = []
        try {
          await call('doc:update', { sheetId, update: toB64(update) })
          refused = 0
        } catch (err) {
          // Kept and sent again: later edits build on it.
          pending.unshift(update)
          if (++refused === 2 || closed) errorRef.current(err.message)
          if (!timer && !closed) timer = setTimeout(flush, RETRY_MS)
        }
      })
      return sending
    }
    const onUpdate = (update, origin) => {
      if (origin === 'remote') return
      pending.push(update)
      if (!timer) timer = setTimeout(flush, SEND_MS)
    }
    const hidden = () => { if (document.visibilityState === 'hidden') flush() }
    ydoc.on('update', onUpdate)
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('beforeunload', flush)
    flushRef.current = flush
    return () => {
      closed = true
      flush()
      ydoc.off('update', onUpdate)
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('beforeunload', flush)
    }
  }, [sheetId, ydoc])
  useEffect(() => { if (canEdit) flushRef.current() }, [canEdit]) // what waited for edit access
  useResend(runs, { kind: 'doc', sheetId, ydoc, flushRef, canEditRef, onError })

  const nameOf = (identity) => {
    const m = members.find((x) => x.identity === identity)
    return !m ? 'Someone' : m.isMe ? 'You (other device)' : m.name || 'Unnamed'
  }
  const presentWhere = new Map(present.map((p) => [p.identity, 'here']))
  const cursors = present.filter((p) => p.cursor).map((p) => ({ key: p.device, name: nameOf(p.identity), color: colourFor(p.identity), cursor: p.cursor }))

  if (!info) return <div className='loading'>Opening document...</div>
  if (!arrived) return <div className='loading'>Waiting for the document to arrive from the people in it...</div>

  const note = info.frozen
    ? (info.frozen.removed
        ? 'The owner removed you from this document. This is a read-only copy of what you had.'
        : info.frozen.tidied ? 'Updating this document...' : 'The owner changed who is in this document. Opening the new copy...')
    : info.newer ? 'This document was made with a newer version of PearOffice. Update PearOffice to edit it.' : null

  return (
    <div className='doc'>
      <FileBar
        sheetId={sheetId}
        noun='document'
        title={title}
        myRole={info.myRole}
        frozen={info.frozen}
        canEdit={canEdit}
        badge={!canEdit && <span className='badge view-only'>{hasEditRole && !info.writable && !info.frozen ? 'Getting edit access...' : 'View only'}</span>}
        phone={phone}
        members={members}
        present={presentWhere}
        onTitleChange={onTitleChange}
        onError={onError}
        onGone={onGone}
        menuItems={() => {
          const memberName = (identity) => (members.find((x) => x.identity === identity) || {}).name || ''
          const save = (format, level) => exportDocument(ydoc, title, format, sheetId, level, { nameOf: memberName }).catch((err) => onError(err.message))
          const size = pageSize || defaultPageSize()
          return [
            { label: 'Find and replace', onSelect: () => setFinding(true) },
            { label: 'Version history', className: 'version-history', onSelect: () => setHistory(true) },
            threads.length > 0 && { label: 'Comments' + (openThreads ? ' (' + openThreads + ' open)' : ''), className: 'comments-item', onSelect: () => (phone ? setCommentsList(true) : setCommentsPanel(true)) },
            {
              label: 'View',
              className: 'view-sub',
              items: [
                { label: outline ? 'Hide the outline' : 'Show the outline', onSelect: toggleOutline },
                { label: showPages ? 'Hide page breaks' : 'Show page breaks', className: 'view-pages', onSelect: () => setShowPages(!showPages) },
                { label: showMarks ? 'Hide formatting marks' : 'Show formatting marks', className: 'view-marks', onSelect: () => setShowMarks(!showMarks) }
              ]
            },
            // The page PDF, printing, .docx and .odt use, kept in the document.
            canEdit && {
              label: 'Page size',
              className: 'page-size-sub',
              items: Object.entries(PAGE_SIZES).map(([k, v]) => ({ label: v.label, className: 'page-size-' + k + (size === k ? ' on' : ''), onSelect: () => ydoc.getMap('meta').set('pageSize', k) }))
            },
            '-',
            {
              label: 'Save as',
              className: 'save-sub',
              items: [
                { label: 'Word (.docx)', onSelect: () => save('docx') },
                { label: 'OpenDocument (.odt)', onSelect: () => save('odt') },
                { label: 'E-book (.epub)', onSelect: () => save('epub') },
                { label: 'Markdown (.md)', onSelect: () => save('md') },
                { label: 'Plain text (.txt)', onSelect: () => save('txt') },
                {
                  label: 'PDF',
                  items: [
                    { label: 'Smaller file (for email)', onSelect: () => save('pdf', 'small') },
                    { label: 'Standard', onSelect: () => save('pdf', 'standard') },
                    { label: 'High quality (for printing)', onSelect: () => save('pdf', 'high') }
                  ]
                }
              ]
            },
            !phone && { label: 'Print...', onSelect: () => save('print') },
            canEdit && { label: 'Paste as plain text', onSelect: () => editorRef.current && pastePlain(editorRef.current).catch((err) => onError(err.message)) }
          ]
        }}
      >
        {!phone && <button className='find-button icon-button title-action' title='Find and replace (Ctrl+F)' aria-label='Find' onClick={() => setFinding(!finding)}><MagnifyingGlass size={18} /></button>}
      </FileBar>
      {note && <div className='banner info'>{note}</div>}
      {restored && <div className='toast' role='status'>{restored}</div>}
      <FontPanel sheetId={sheetId} fonts={fonts} />
      {history && <History sheetId={sheetId} members={members} canEdit={canEdit} editor={editorRef.current} phone={phone} onError={onError} onClose={(msg) => { setHistory(false); if (msg) { setRestored(msg); setTimeout(() => setRestored(null), 4000) } }} />}
      {/* The editor stays while version history is open, hidden. */}
      <div className={'doc-live' + (history ? ' hidden' : '')}>
      <DocEditor files={files} folders={folders} members={members} onOpenFile={onOpenFile} onOpenFolder={onOpenFolder} sheetId={sheetId} pictures={pictures} ydoc={ydoc} canEdit={canEdit} phone={phone} finding={finding} setFinding={setFinding} outline={outline} toggleOutline={toggleOutline} editorRef={editorRef} onBlur={() => flushRef.current()} cursors={cursors} onCursor={onCursor} showPages={showPages} showMarks={showMarks} toggleMarks={() => setShowMarks(!showMarks)} pageSize={pageSize || defaultPageSize()} threads={threads} commentsPanel={commentsPanel} setCommentsPanel={setCommentsPanel} commentsList={commentsList} setCommentsList={setCommentsList} fonts={fonts} fontsLoaded={fontsLoaded} onError={onError} />
      </div>
    </div>
  )
}

function DocEditor ({ sheetId, files, folders, members, onOpenFile, onOpenFolder, pictures, ydoc, canEdit, phone, finding, setFinding, outline, toggleOutline, editorRef, onBlur, cursors, onCursor, showPages, showMarks, toggleMarks, pageSize, threads, commentsPanel, setCommentsPanel, commentsList, setCommentsList, fonts, fontsLoaded, onError }) {
  const errorRef = useRef(onError)
  errorRef.current = onError
  const toolRow = useToolOverflow(!phone)
  const canEditRef = useRef(canEdit)
  canEditRef.current = canEdit
  // A short note when a paste left something out.
  const [toast, setToast] = useState(null)
  const toastTimer = useRef(null)
  useEffect(() => () => clearTimeout(toastTimer.current), [])
  const showToast = useRef(null)
  showToast.current = (text) => {
    clearTimeout(toastTimer.current)
    setToast(text)
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS)
  }
  const others = useMemo(() => remoteCursors(), [ydoc])
  const atKeyRef = useRef(null)
  // Comments: Ctrl+Alt+M and a click on highlighted text, set below.
  const commentKeyRef = useRef(() => false)
  const openThreadRef = useRef(() => {})
  // Pictures from a file, the clipboard or a drop: shrunk, stored, then put
  // in at `at` (or the cursor).
  const addRef = useRef(null)
  addRef.current = async (files, at = null, aim = null) => {
    const list = [...files].filter((f) => isPicture(f.type))
    if (!list.length) { errorRef.current('This kind of picture cannot be added.'); return }
    for (const file of list) {
      try {
        const p = await preparePicture(file)
        const a = await call('doc:addPicture', { sheetId, bytes: toB64(p.bytes), mime: p.mime, width: p.w, height: p.h })
        pictures.put(a.ref, p.bytes, p.mime)
        const node = { type: 'image', attrs: { ref: a.ref, hash: a.hash, mime: a.mime, w: a.w, h: a.h } }
        // Dropped on a picture or a group: snapped there, the next files
        // into its empty spaces or new columns.
        const ed = editorRef.current
        if (aim && dropNewPicture(ed.view, aim, ed.schema.nodeFromJSON(node))) continue
        const c = ed.chain().focus()
        ;(at === null ? c.insertContent(node) : c.insertContentAt(at, node)).run()
      } catch (err) { errorRef.current(err.message) }
    }
  }
  // Pictures pasted from another document: stored again in this one, and
  // the pasted nodes pointed at the new copies.
  const adoptRef = useRef(null)
  adoptRef.current = async (found) => {
    const r = await adoptPictures(found, { sheetId })
    const ed = editorRef.current
    if (r.done.size && ed && !ed.isDestroyed) {
      for (const a of r.done.values()) pictures.put(a.ref, a.bytes, a.mime)
      const tr = ed.state.tr
      ed.state.doc.descendants((n, pos) => {
        const a = n.type.name === 'image' && r.done.get(n.attrs.ref)
        if (a) tr.setNodeMarkup(pos, undefined, { ...n.attrs, ref: a.ref, hash: a.hash, mime: a.mime, w: a.w, h: a.h })
      })
      if (tr.docChanged) ed.view.dispatch(tr.setMeta('addToHistory', false))
    }
    if (r.lost) showToast.current('Some parts of what you pasted, such as pictures, were left out.')
  }
  // A copy or cut keeps its pictures' bytes for a paste into another document.
  const noteCopy = (view) => {
    const list = []
    view.state.selection.content().content.descendants((n) => { if (n.type.name === 'image') list.push(n.attrs) })
    noteCopied(list, pictures)
    return false
  }
  const editor = useEditor({
    editable: canEdit,
    extensions: [
      ...documentExtensions().filter((x) => x.name !== 'image' && x.name !== 'pictureGroup' && x.name !== 'chip' && x.name !== 'dropdown' && x.name !== 'comment'),
      CommentMark.configure({ onComment: () => commentKeyRef.current(), onOpen: (id) => openThreadRef.current(id) }),
      PictureView.configure({ cache: pictures }),
      PictureGroupView,
      ChipView,
      DropdownView,
      Collaboration.configure({ document: ydoc, field: 'body' }),
      Typography,
      Placeholder.configure({ placeholder: () => (canEditRef.current ? 'Type here to start your document.' : 'This document is empty.') }),
      CharacterCount,
      FindReplace,
      LayoutMarks,
      RemoteCursors.configure({ others })
    ],
    editorProps: {
      attributes: { class: 'doc-body', 'aria-label': 'Document' },
      // Up, Down, Enter, Tab and Esc while the @ menu is open.
      handleKeyDown: (view, e) => (atKeyRef.current ? atKeyRef.current(e) : false),
      // Word, Google Docs, LibreOffice and web pages, tidied as an import is.
      // A copy from a document here is already in the editor's terms.
      transformPastedHTML: (html) => {
        if (/data-pm-slice/.test(html)) return html
        const t = tidyPaste(html)
        if (t.dropped) showToast.current('Some parts of what you pasted, such as pictures, were left out.')
        return t.html
      },
      // Plain text that looks like Markdown comes in formatted. Shift paste
      // (plain) keeps the text as typed.
      clipboardTextParser: (text, $context, plain, view) => {
        const t = plain ? null : markdownPaste(text)
        if (!t) return null
        if (t.dropped) showToast.current('Some parts of what you pasted, such as pictures, were left out.')
        const dom = new DOMParser().parseFromString(t.html, 'text/html').body
        return PMDOMParser.fromSchema(view.state.schema).parseSlice(dom, { context: $context })
      },
      // Pictures copied from here say which file they came from.
      clipboardSerializer: pictureClipboard(() => editorRef.current.schema, sheetId),
      handleDOMEvents: {
        copy: noteCopy,
        cut: noteCopy,
        // Files dragged over a picture or a group show the snap zones
        // (proposals/2026-12-01-picture-snapping.md).
        dragover: (view, e) => { if (canEditRef.current && [...((e.dataTransfer && e.dataTransfer.types) || [])].includes('Files')) fileDragOver(view, e); return false },
        dragleave: (view, e) => { if (!e.relatedTarget || !view.dom.contains(e.relatedTarget)) fileDragEnd(); return false },
        // A drop on a picture or a group, even just outside the text (the
        // edges), is ours; anywhere else the editor's handleDrop below.
        drop: (view, e) => {
          const files = [...((e.dataTransfer && e.dataTransfer.files) || [])]
          if (!files.length || !canEditRef.current) return false
          const aim = fileDropTarget(view, e)
          if (!aim) return false
          e.preventDefault()
          addRef.current(files, null, aim)
          return true
        }
      },
      // A copied picture (a screenshot, say) or a picture file. Pictures
      // copied from another document are stored again in this one.
      handlePaste: (view, event) => {
        const html = (event.clipboardData && event.clipboardData.getData('text/html')) || ''
        if (/data-pm-slice/.test(html)) {
          const found = canEditRef.current ? foreignPictures(html, sheetId) : []
          if (found.length) setTimeout(() => adoptRef.current(found).catch(() => {}), 0)
          return false
        }
        const files = pastedPictures(event.clipboardData)
        if (!files.length) {
          // No picture file in the paste: ask the desktop app for the one on
          // the clipboard (a picture copied in a browser, say).
          if (!canEditRef.current || !looksLikePicture(event.clipboardData)) return false
          event.preventDefault()
          clipboardPictureFile().then((file) => { if (file) addRef.current([file]) }).catch(() => {})
          return true
        }
        if (!canEditRef.current) return true
        event.preventDefault()
        addRef.current(files)
        return true
      },
      handleDrop: (view, event, slice, moved) => {
        const files = [...((event.dataTransfer && event.dataTransfer.files) || [])]
        if (moved || !files.length) return false
        event.preventDefault()
        if (!canEditRef.current) return true
        const aim = fileDropTarget(view, event)
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
        addRef.current(files, at ? at.pos : null, aim)
        return true
      }
    },
    onBlur
  }, [ydoc])
  useEffect(() => { if (editor) editor.setEditable(canEdit) }, [editor, canEdit])
  useEffect(() => { editorRef.current = editor }, [editor, editorRef])

  // The others' cursors in, this person's cursor out.
  const cursorsKey = JSON.stringify(cursors)
  useEffect(() => { others.set(cursors) }, [others, cursorsKey])
  const onCursorRef = useRef(onCursor)
  onCursorRef.current = onCursor
  useEffect(() => {
    if (!editor) return
    let redraw = null
    const report = ({ transaction }) => {
      if (transaction && !transaction.docChanged && !transaction.selectionSet) return
      // The cursor plugin hides the others' cursors after this person adds or
      // removes a paragraph, until the mapping catches up: draw them again.
      if (transaction && transaction.docChanged && !redraw) redraw = setTimeout(() => { redraw = null; others.refresh() }, 0)
      const c = cursorOf(editor.state)
      if (c) onCursorRef.current(c)
    }
    report({})
    editor.on('transaction', report)
    return () => { clearTimeout(redraw); editor.off('transaction', report) }
  }, [editor, others])

  // @ chips (proposals/2026-10-26-document-chips.md): the menu while an @
  // is typed, and the document's move to the schema version with chips.
  const [at, setAt] = useState(null) // { from, to, query }
  const atOff = useRef(null) // the @ that Esc closed the menu on
  const [atSel, setAtSel] = useState(0)
  useEffect(() => {
    if (!editor) return
    const look = ({ transaction }) => {
      const t = canEditRef.current ? atTrigger(editor.state) : null
      if (!t || t.from !== atOff.current) atOff.current = null
      setAt((was) => {
        const next = t && t.from !== atOff.current ? t : null
        return was && next && was.from === next.from && was.to === next.to && was.query === next.query ? was : next
      })
      if (transaction && canEditRef.current && addsChip(transaction) && (ydoc.getMap('meta').get('version') || 1) < CHIPS_VERSION) call('doc:useChips', { sheetId }).catch(() => {})
      // Dropdowns (proposals/2026-10-29-document-dropdowns.md) need version 4.
      if (transaction && canEditRef.current && addsDropdown(transaction) && (ydoc.getMap('meta').get('version') || 1) < DROPDOWNS_VERSION) call('doc:useDropdowns', { sheetId }).catch(() => {})
      // Picture groups (proposals/2026-12-01-picture-snapping.md) need version 5.
      if (transaction && canEditRef.current && addsPictureGroup(transaction) && (ydoc.getMap('meta').get('version') || 1) < PICTURE_GROUPS_VERSION) call('doc:usePictureGroups', { sheetId }).catch(() => {})
      // Page breaks (proposals/2026-12-04-document-page-layout.md) need version 6.
      if (transaction && canEditRef.current && addsPageBreak(transaction) && (ydoc.getMap('meta').get('version') || 1) < PAGE_BREAKS_VERSION) call('doc:usePageBreaks', { sheetId }).catch(() => {})
      // Columns (proposals/2026-12-08-document-columns.md) need version 8.
      if (transaction && canEditRef.current && addsColumns(transaction) && (ydoc.getMap('meta').get('version') || 1) < COLUMNS_VERSION) call('doc:useColumns', { sheetId }).catch(() => {})
    }
    editor.on('transaction', look)
    return () => editor.off('transaction', look)
  }, [editor, ydoc, sheetId])
  useEffect(() => setAtSel(0), [at && at.query])

  // Formatting marks on or off.
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(layoutKey, { marks: showMarks }).setMeta('addToHistory', false))
  }, [editor, showMarks])
  // Show page breaks: the document laid out as its PDF would be, again
  // half a second after edits stop, and a line before each page's first
  // block. Pictures keep their shape without being fetched.
  useEffect(() => {
    if (!editor) return
    const set = (pages) => { if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(layoutKey, { pages }).setMeta('addToHistory', false)) }
    if (!showPages) { set([]); return }
    let timer = null
    let run = 0
    let alive = true
    const measure = async () => {
      const id = ++run
      try {
        const page = await embedFonts(toHtml(docToJson(ydoc), '', new Map(), { pageSize, layout: true }), sheetId, fontsIn(ydoc))
        if (!alive || id !== run) return
        const r = await measurePages(page, pageSize)
        if (!alive || id !== run || editor.isDestroyed) return
        const at = blockPositions(editor.state.doc)
        // Changed meanwhile: the next run puts them right.
        if (r.count !== at.length) return
        set(r.starts.map((x) => ({ pos: at[x.index], page: x.page })))
      } catch {}
    }
    const later = () => { clearTimeout(timer); timer = setTimeout(measure, LAYOUT_MS) }
    measure()
    editor.on('update', later)
    return () => { alive = false; clearTimeout(timer); editor.off('update', later); set([]) }
  }, [editor, showPages, pageSize, ydoc, fontsLoaded])

  const s = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      if (!ed) return null
      const para = ed.state.selection.$from.parent
      const ts = ed.getAttributes('textStyle')
      const heading = ed.isActive('heading') ? 'h' + ed.getAttributes('heading').level : null
      const text = ed.state.doc.textBetween(0, ed.state.doc.content.size, ' ', ' ')
      return {
        canUndo: ed.can().undo(),
        canRedo: ed.can().redo(),
        style: heading || para.attrs.blockStyle || 'normal',
        font: ts.fontFamily || '',
        size: ts.fontSize ? String(parseFloat(ts.fontSize)) : DEFAULT_SIZE,
        color: ts.color || null,
        highlight: ed.getAttributes('highlight').color || null,
        bold: ed.isActive('bold'),
        italic: ed.isActive('italic'),
        underline: ed.isActive('underline'),
        strike: ed.isActive('strike'),
        sup: ed.isActive('superscript'),
        sub: ed.isActive('subscript'),
        align: para.attrs.textAlign || 'left',
        lineHeight: para.attrs.lineHeight || '1.15',
        spaceAfter: para.attrs.spaceAfter !== 'none',
        bullet: ed.isActive('bulletList'),
        ordered: ed.isActive('orderedList'),
        task: ed.isActive('taskList'),
        link: ed.isActive('link'),
        href: ed.getAttributes('link').href || '',
        quote: ed.isActive('blockquote'),
        code: ed.isActive('codeBlock'),
        table: ed.isActive('table'),
        columns: (() => { const c = columnsAt(ed.state); return c ? { count: c.node.attrs.count, line: !!c.node.attrs.line } : null })(),
        picture: ed.state.selection instanceof NodeSelection && ed.state.selection.node.type.name === 'image' ? { pos: ed.state.selection.from, align: ed.state.selection.node.attrs.align || 'center', alt: ed.state.selection.node.attrs.alt || '', href: ed.state.selection.node.attrs.href || '', inGroup: ed.state.selection.$from.parent.type.name === 'pictureGroup', zoom: ed.state.selection.node.attrs.zoom || 100, fit: ed.state.selection.node.attrs.fit || null } : null,
        empty: ed.state.selection.empty,
        words: ed.storage.characterCount.words(),
        chars: ed.storage.characterCount.characters(),
        charsNoSpaces: text.replace(/\s/g, '').length
      }
    }
  })

  // One menu or palette at a time, placed under its button on the screen
  // (a row that scrolls sideways would clip it).
  const [menu, setMenu] = useState(null) // { kind, top, left }
  const [linking, setLinking] = useState(null) // the link being typed, or null
  const [picLinking, setPicLinking] = useState(null) // the picture whose link is being typed, or null
  useEffect(() => {
    if (picLinking !== null && (!s.picture || s.picture.pos !== picLinking)) setPicLinking(null)
  }, [picLinking, s.picture])
  // Links to web pages, files and folders (pearLinks.js).
  const links = usePearLinks({ files, folders, onOpenFile, onOpenFolder })
  const atList = useMemo(() => (at ? atItems(at.query, { members, files: links.usable.filter((f) => f.sheetId !== sheetId), folders, dropdown: true, pageBreak: true }) : []), [at, members, files, folders]) // eslint-disable-line react-hooks/exhaustive-deps
  function pickAt (it) {
    if (!at || !it) return
    // Dropdown: the @ goes and the dropdown menu opens at the caret.
    if (it.kind === 'pageBreak') {
      editor.chain().focus().deleteRange({ from: at.from, to: at.to }).run()
      insertPageBreak(editor, errorRef.current)
      return
    }
    if (it.kind === 'dropdown') {
      editor.chain().focus().deleteRange({ from: at.from, to: at.to }).run()
      const c = editor.view.coordsAtPos(at.from)
      setMenu({ kind: 'dropdown', top: c.bottom + 4, left: Math.max(4, Math.min(c.left, window.innerWidth - 220)) })
      return
    }
    editor.chain().focus().insertContentAt({ from: at.from, to: at.to }, [{ type: 'chip', attrs: chipFor(it) }, { type: 'text', text: ' ' }]).run()
    // Pick a date: today, then the calendar.
    if (it.pick) {
      const pos = at.from
      requestAnimationFrame(() => { const dom = editor.view.nodeDOM(pos); const b = dom && dom.querySelector && dom.querySelector('.chip-calendar'); if (b) b.click() })
    }
  }
  atKeyRef.current = atList.length
    ? (e) => {
        const n = atList.length
        if (e.key === 'ArrowDown') { setAtSel((i) => (i + 1) % n); return true }
        if (e.key === 'ArrowUp') { setAtSel((i) => (i - 1 + n) % n); return true }
        if (e.key === 'Enter' || e.key === 'Tab') { pickAt(atList[Math.min(atSel, n - 1)]); return true }
        if (e.key === 'Escape') { atOff.current = at.from; setAt(null); return true }
        return false
      }
    : null
  // Dropdowns: the document's lists, the pills' context and Edit choices.
  const lists = useLists(ydoc)
  const [editingList, setEditingList] = useState(null) // a list id
  const dropCtx = useMemo(() => ({ ydoc, canEdit, phone, onEditList: setEditingList }), [ydoc, canEdit, phone])
  const addDropdown = (listId) => { setMenu(null); insertDropdown(editor, listId) }
  const addList = () => {
    try {
      const id = newList(ydoc, 'Choices')
      addDropdown(id)
      setEditingList(id)
    } catch (err) { errorRef.current(err.message) }
  }
  const chipCtx = useMemo(() => ({ sheetId, members, placeOf: links.placeOf, canEdit }), [sheetId, members, files, folders, canEdit]) // eslint-disable-line react-hooks/exhaustive-deps
  const openHref = (href) => { const p = pearLink(href); links.open(p || { url: href }) }
  const atLink = s && s.link && s.href ? textLink(s.href, links.placeOf) : null
  const atFile = atLink && atLink.file
  useEffect(() => { if (atFile) links.follow(atFile) }, [atFile]) // eslint-disable-line react-hooks/exhaustive-deps
  function openMenu (kind, button) {
    if (menu && menu.kind === kind) { setMenu(null); return }
    setMenu({ kind, style: popAt(button, 200) })
  }
  const run = (fn) => { setMenu(null); fn(editor.chain().focus()).run() }

  // Insert a picture: the file picker here. On a phone, a menu: the
  // system photo picker or the shell's file picker.
  const fileRef = useRef(null)
  function pickPicture (e) {
    if (!phone) { fileRef.current.click(); return }
    openMenu('picture', e.currentTarget)
  }
  async function pickFrom (source) {
    setMenu(null)
    try {
      const picked = await call('app:pickFile', { images: true, source })
      if (!picked || picked.canceled) return
      const type = picked.mime || ({ png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic' }[(/\.([^.]+)$/.exec(picked.name || '') || [])[1]?.toLowerCase()] || 'image/jpeg')
      await addRef.current([new File([fromB64(picked.base64)], picked.name || 'picture', { type })])
    } catch (err) { errorRef.current(err.message) }
  }
  // The selected picture's bubble follows it when the page scrolls.
  const [, rescrolled] = useState(0)

  // Comments (proposals/2026-12-04-document-comments.md). The selected
  // thread is highlighted more strongly; `draft` while a new comment is
  // written (its text's range is kept in the comment plugin, commentMarks.js).
  const [selThread, setSelThread] = useState(null)
  const [draft, setDraft] = useState(false)
  const [showResolved, setShowResolved] = useState(false)
  const [phoneThread, setPhoneThread] = useState(null) // the thread in the phone's sheet
  const [ctxMenu, setCtxMenu] = useState(null) // the right-click menu { x, y, items }
  const [, setTick] = useState(0) // the threads' order and quotes follow the text
  useEffect(() => {
    if (!editor) return
    const f = () => setTick((n) => n + 1)
    editor.on('update', f)
    return () => editor.off('update', f)
  }, [editor])
  const doc = editor ? editor.state.doc : null
  const ordered = useMemo(() => {
    if (!doc || !threads.length) return []
    const ranges = threadRanges(doc)
    return inTextOrder(threads, doc).map((t) => ({ ...t, quote: (ranges.get(t.id) || []).map((r) => doc.textBetween(r.from, r.to, ' ', ' ')).join(' ') }))
  }, [threads, doc])
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const open = new Set(threads.filter((t) => showResolved || !t.resolved).map((t) => t.id))
    editor.view.dispatch(editor.state.tr.setMeta(commentKey, { open, all: new Set(threads.map((t) => t.id)), selected: selThread }).setMeta('addToHistory', false))
  }, [editor, threads, selThread, showResolved])
  const setDraftRange = (range) => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(commentKey, { draft: range }).setMeta('addToHistory', false))
    setDraft(!!range)
  }
  function startComment () {
    if (!canEditRef.current || !editor) return false
    const { from, to, empty } = editor.state.selection
    if (empty || !editor.state.doc.textBetween(from, to, ' ', ' ').trim()) { errorRef.current('Select the text to comment on first.'); return true }
    setDraftRange({ from, to })
    setPhoneThread(null)
    if (!phone) setCommentsPanel(true)
    return true
  }
  async function sendDraft (text) {
    const range = commentKey.getState(editor.state).draft
    setDraftRange(null)
    try {
      const { commentId } = await call('doc:addComment', { sheetId, text })
      const now = commentKey.getState(editor.state)
      if (range) markThread(editor, range.from, range.to, commentId)
      else if (now && now.draft) markThread(editor, now.draft.from, now.draft.to, commentId)
      setSelThread(commentId)
      if (phone) setPhoneThread(commentId)
    } catch (err) { errorRef.current(err.message) }
  }
  const actComment = (what, args) => call('doc:' + what, { sheetId, ...args })
    .then((r) => { if (what === 'deleteComment' && r && r.gone && canEditRef.current) unmarkThread(editor, args.id) })
    .catch((err) => errorRef.current(err.message))
  // A thread picked in the panel or the list: its text selected.
  function selectThread (t) {
    setSelThread(t.id)
    const r = (threadRanges(editor.state.doc).get(t.id) || [])[0]
    if (r) editor.chain().setTextSelection({ from: r.from, to: r.to }).scrollIntoView().run()
    if (phone) { setCommentsList(false); setPhoneThread(t.id) }
  }
  // Highlighted text clicked or tapped.
  function openThread (id) {
    setSelThread(id)
    if (phone) { setCommentsList(false); setPhoneThread(id) } else setCommentsPanel(true)
  }
  commentKeyRef.current = startComment
  openThreadRef.current = openThread
  const contextMenu = (e) => {
    if (phone || !editor) return
    const at = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
    const ids = at ? threadsAt(editor.state, at.pos) : []
    const items = [
      canEdit && !editor.state.selection.empty && { label: 'Comment', className: 'ctx-comment', onSelect: startComment },
      ids.length > 0 && { label: 'Open comment', className: 'ctx-open-comment', onSelect: () => openThread(ids[0]) }
    ].filter(Boolean)
    if (!items.length) return
    e.preventDefault()
    setCtxMenu({ x: e.clientX, y: e.clientY, items })
  }
  const openCount = threads.filter((t) => !t.resolved).length
  const panelShown = !phone && (commentsPanel === true || (commentsPanel === 'auto' && (draft || openCount > 0)))

  // Ctrl+F (Cmd+F) opens find, as in the sheet.
  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); setFinding(true) }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && canEdit) { e.preventDefault(); setLinking(s ? s.href : '') }
    // Ctrl+Shift+V (Cmd+Shift+V): paste as plain text.
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v' && canEdit) { e.preventDefault(); pastePlain(editor).catch(() => {}) }
    // Ctrl+Shift+8 (Word's key): formatting marks on or off.
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'Digit8' || e.key === '8' || e.key === '*')) { e.preventDefault(); toggleMarks() }
  }

  if (!editor || !s) return <div className='loading'>Opening document...</div>
  const ICON = phone ? 20 : 18
  const btn = (label, Icon, active, onClick, extra = {}) => (
    <button title={label} aria-label={label} aria-pressed={active === undefined ? undefined : !!active} className={active ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={onClick} {...extra}><Icon size={ICON} /></button>
  )
  const AlignIcon = (ALIGNS.find((a) => a[0] === s.align) || ALIGNS[0])[2]

  return (
    <div className='doc-main' onKeyDown={onKeyDown}>
      <div ref={toolRow.ref} className={'doc-tools' + (phone ? ' phone' : '')} role='toolbar' aria-label='Formatting' hidden={!canEdit}>
        {btn('Undo (Ctrl+Z)', ArrowCounterClockwise, undefined, () => editor.chain().focus().undo().run(), { disabled: !s.canUndo })}
        {btn('Redo (Ctrl+Y)', ArrowClockwise, undefined, () => editor.chain().focus().redo().run(), { disabled: !s.canRedo })}
        <span className='sep' />
        <select aria-label='Paragraph style' title='Paragraph style' className='style-select' value={s.style} onChange={(e) => run((c) => c.setBlockStyle(e.target.value))}>
          {STYLES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
        <FontSelect builtin={FONTS} className='font-select' value={s.font} sheetId={sheetId} fonts={fonts} onPick={(v) => run((c) => (v ? c.setFontFamily(v) : c.unsetFontFamily()))} onError={onError} />
        <select aria-label='Font size' title='Font size' className='size-select' value={s.size} onChange={(e) => run((c) => (e.target.value === DEFAULT_SIZE ? c.unsetFontSize() : c.setFontSize(e.target.value + 'pt')))}>
          {(SIZES.includes(Number(s.size)) ? SIZES : [...SIZES, Number(s.size)].sort((a, b) => a - b)).map((n) => <option key={n} value={String(n)}>{n}</option>)}
        </select>
        <span className='sep' />
        {btn('Bold (Ctrl+B)', TextB, s.bold, () => editor.chain().focus().toggleBold().run(), { className: 'fmt-b' + (s.bold ? ' on' : '') })}
        {btn('Italic (Ctrl+I)', TextItalic, s.italic, () => editor.chain().focus().toggleItalic().run())}
        {btn('Underline (Ctrl+U)', TextUnderline, s.underline, () => editor.chain().focus().toggleUnderline().run())}
        {btn('Strikethrough', TextStrikethrough, s.strike, () => editor.chain().focus().toggleStrike().run())}
        <button title='Text colour' aria-label='Text colour' className='swatch-button' onMouseDown={(e) => e.preventDefault()} onClick={(e) => openMenu('color', e.currentTarget)}>
          <span className='icon-swatch'><TextAUnderline size={ICON} /><span className='swatch-bar' style={{ background: s.color || 'currentColor' }} /></span>
        </button>
        <button title='Highlight' aria-label='Highlight' className='swatch-button' onMouseDown={(e) => e.preventDefault()} onClick={(e) => openMenu('highlight', e.currentTarget)}>
          <span className='icon-swatch'><Highlighter size={ICON} /><span className='swatch-bar' style={{ background: s.highlight || 'transparent' }} /></span>
        </button>
        {btn('Superscript', TextSuperscript, s.sup, () => editor.chain().focus().toggleSuperscript().run())}
        {btn('Subscript', TextSubscript, s.sub, () => editor.chain().focus().toggleSubscript().run())}
        <span className='sep' />
        {btn('Alignment', AlignIcon, undefined, (e) => openMenu('align', e.currentTarget), { 'aria-haspopup': 'menu', className: 'align-button' })}
        {btn('Line spacing', ArrowsDownUp, undefined, (e) => openMenu('spacing', e.currentTarget), { 'aria-haspopup': 'menu' })}
        {btn('Bulleted list', ListBullets, s.bullet, () => editor.chain().focus().toggleBulletList().run())}
        {btn('Numbered list', ListNumbers, s.ordered, () => editor.chain().focus().toggleOrderedList().run())}
        {btn('Checklist', ListChecks, s.task, () => editor.chain().focus().toggleTaskList().run())}
        {btn('Dropdown', CaretCircleDown, undefined, (e) => openMenu('dropdown', e.currentTarget), { 'aria-haspopup': 'menu', className: 'dropdown-button' })}
        {btn('Decrease indent (Shift+Tab)', TextOutdent, undefined, () => outdent(editor))}
        {btn('Increase indent (Tab)', TextIndent, undefined, () => indent(editor))}
        <span className='sep' />
        {btn('Link (Ctrl+K)', LinkSimple, s.link, () => setLinking(linking === null ? s.href : null))}
        {btn('Comment (Ctrl+Alt+M)', ChatCircleText, undefined, startComment, { className: 'comment-button tool-keep', disabled: s.empty })}
        {btn('Quote', Quotes, s.quote, () => editor.chain().focus().toggleBlockquote().run())}
        {btn('Code block', CodeBlock, s.code, () => editor.chain().focus().toggleCodeBlock().run())}
        {btn('Horizontal line', Minus, undefined, () => editor.chain().focus().setHorizontalRule().run())}
        {btn('Page break (Ctrl+Enter)', FileDashed, undefined, () => insertPageBreak(editor, errorRef.current), { className: 'page-break-button' })}
        {btn('Columns', ColumnsIcon, !!s.columns, (e) => openMenu('columns', e.currentTarget), { 'aria-haspopup': 'menu', className: 'columns-button' + (s.columns ? ' on' : '') })}
        {btn('Insert a picture', ImageIcon, undefined, pickPicture, { className: 'picture-button', 'aria-haspopup': phone ? 'menu' : undefined })}
        <input ref={fileRef} type='file' accept='image/*' multiple hidden className='picture-input' onChange={(e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) addRef.current(files) }} />
        {btn('Table', Table, s.table, (e) => (s.table ? openMenu('table', e.currentTarget) : editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()), { 'aria-haspopup': s.table ? 'menu' : undefined, className: 'table-button' + (s.table ? ' on' : '') })}
        <span className='sep' />
        {btn('Change case', TextAa, undefined, (e) => openMenu('case', e.currentTarget), { 'aria-haspopup': 'menu', disabled: s.empty })}
        {btn('Clear formatting', Eraser, undefined, () => editor.chain().focus().unsetAllMarks().unsetTextAlign().run())}
        {btn('Outline', TreeView, outline, toggleOutline, { className: 'outline-button' + (outline ? ' on' : '') })}
        {toolRow.moreButton}
      </div>
      {menu && <div className='doc-scrim' onMouseDown={() => setMenu(null)} />}
      {menu && (menu.kind === 'color' || menu.kind === 'highlight') && (
        <span className='palette doc-pop' role='menu' style={menu.style}>
          {(menu.kind === 'color' ? COLOURS : HIGHLIGHTS).map((c) => (
            <button key={c} className='swatch' style={{ background: c }} title={c} aria-label={c} onClick={() => run((ch) => (menu.kind === 'color' ? ch.setColor(c) : ch.setHighlight({ color: c })))} />
          ))}
          <button className='swatch none' title='None' aria-label='None' onClick={() => run((ch) => (menu.kind === 'color' ? ch.unsetColor() : ch.unsetHighlight()))}>×</button>
        </span>
      )}
      {menu && menu.kind === 'picture' && (
        <ul className='menu doc-pop' role='menu' style={menu.style}>
          <li role='menuitem' className='picture-photo' onClick={() => pickFrom('photos')}><Images size={16} /> Choose a photo</li>
          <li role='menuitem' className='picture-file' onClick={() => pickFrom('files')}><FileImage size={16} /> Choose a file</li>
        </ul>
      )}
      {menu && menu.kind === 'align' && (
        <ul className='menu doc-pop' role='menu' style={menu.style}>
          {ALIGNS.map(([v, label, Icon]) => (
            <li key={v} role='menuitemradio' aria-checked={s.align === v} className={'align-' + v + (s.align === v ? ' on' : '')} onClick={() => run((c) => c.setTextAlign(v))}><Icon size={16} /> {label}</li>
          ))}
        </ul>
      )}
      {menu && menu.kind === 'spacing' && (
        <ul className='menu doc-pop' role='menu' style={menu.style}>
          {LINE_HEIGHTS.map((v) => (
            <li key={v} role='menuitemradio' aria-checked={s.lineHeight === v} className={s.lineHeight === v ? 'on' : ''} onClick={() => run((c) => c.setLineHeight(v))}>{s.lineHeight === v ? <Check size={14} /> : <span className='menu-gap' />} {v === '1' ? 'Single' : v === '2' ? 'Double' : v}</li>
          ))}
          <li role='menuitemcheckbox' aria-checked={s.spaceAfter} onClick={() => run((c) => c.toggleSpaceAfter())}>{s.spaceAfter ? <Check size={14} /> : <span className='menu-gap' />} Space after paragraphs</li>
        </ul>
      )}
      {menu && menu.kind === 'columns' && (
        <ul className='menu doc-pop columns-menu' role='menu' style={menu.style}>
          {[1, 2, 3].map((n) => {
            const on = (s.columns ? s.columns.count : 1) === n
            return <li key={n} role='menuitemradio' aria-checked={on} className={on ? 'on' : ''} onClick={() => setColumns(editor, n, errorRef.current, () => setMenu(null))}>{on ? <Check size={14} /> : <span className='menu-gap' />} {['One column', 'Two columns', 'Three columns'][n - 1]}</li>
          })}
          {s.columns && <li role='menuitemcheckbox' aria-checked={s.columns.line} className='columns-line' onClick={() => run((c) => c.toggleColumnLine())}>{s.columns.line ? <Check size={14} /> : <span className='menu-gap' />} Line between</li>}
        </ul>
      )}
      {menu && menu.kind === 'table' && (
        <ul className='menu doc-pop' role='menu' style={menu.style}>
          <li role='menuitem' onClick={() => run((c) => c.addRowBefore())}>Add a row above</li>
          <li role='menuitem' onClick={() => run((c) => c.addRowAfter())}>Add a row below</li>
          <li role='menuitem' onClick={() => run((c) => c.addColumnBefore())}>Add a column to the left</li>
          <li role='menuitem' onClick={() => run((c) => c.addColumnAfter())}>Add a column to the right</li>
          <li role='menuitem' onClick={() => run((c) => c.deleteRow())}>Delete this row</li>
          <li role='menuitem' onClick={() => run((c) => c.deleteColumn())}>Delete this column</li>
          <li role='menuitem' className='danger' onClick={() => run((c) => c.deleteTable())}>Delete the table</li>
        </ul>
      )}
      {menu && menu.kind === 'dropdown' && (
        <ul className='menu doc-pop dropdown-menu' role='menu' style={menu.style}>
          {lists.map((l) => (
            <li key={l.id} role='menuitem' className='dropdown-list' onClick={() => addDropdown(l.id)}>
              <span className='dropdown-list-name'>{l.name}</span>
              <span className='dropdown-list-items'>{l.items.slice(0, 3).map((it) => <ChoicePill key={it.id} text={it.text} color={it.color} />)}</span>
            </li>
          ))}
          <li role='menuitem' className='dropdown-new' onClick={addList}><Plus size={16} /> New list</li>
        </ul>
      )}
      {menu && menu.kind === 'case' && (
        <ul className='menu doc-pop' role='menu' style={menu.style}>
          <li role='menuitem' onClick={() => run((c) => c.command(changeCaseCommand('upper')))}>UPPERCASE</li>
          <li role='menuitem' onClick={() => run((c) => c.command(changeCaseCommand('lower')))}>lowercase</li>
          <li role='menuitem' onClick={() => run((c) => c.command(changeCaseCommand('sentence')))}>Sentence case</li>
          <li role='menuitem' onClick={() => run((c) => c.command(changeCaseCommand('title')))}>Title Case</li>
        </ul>
      )}
      {s.picture && canEdit && !menu && picLinking === null && <PictureBubble editor={editor} picture={s.picture} link={s.picture.href ? textLink(s.picture.href, links.placeOf) : null} onLink={() => setPicLinking(s.picture.pos)} onOpen={() => openHref(s.picture.href)} />}
      {picLinking !== null && canEdit && s.picture && <LinkBar editor={editor} initial={s.picture.href} files={links.usable.filter((f) => f.sheetId !== sheetId)} folders={folders} placeOf={links.placeOf} onSet={(href) => editor.chain().focus().setNodeSelection(picLinking).updateAttributes('image', { href }).setNodeSelection(picLinking).run()} onClose={() => setPicLinking(null)} />}
      {linking !== null && canEdit && <LinkBar editor={editor} initial={linking} files={links.usable.filter((f) => f.sheetId !== sheetId)} folders={folders} placeOf={links.placeOf} onClose={() => setLinking(null)} />}
      {atLink && linking === null && !menu && !s.picture && <TextLinkCard editor={editor} link={atLink} canEdit={canEdit} onOpen={() => openHref(s.href)} onEdit={() => setLinking(s.href)} />}
      {editingList && <ListPanel ydoc={ydoc} listId={editingList} lists={lists} onClose={() => setEditingList(null)} onError={onError} />}
      {atList.length > 0 && <AtMenu items={atList} selected={atSel} sheetId={sheetId} onPick={pickAt} anchor={{ getBoundingClientRect: () => editor.view.coordsAtPos(at.from) }} />}
      {finding && <FindBar editor={editor} canEdit={canEdit} onClose={() => { editor.commands.setFind({ query: '' }); setFinding(false) }} />}
      <div className='doc-row'>
        {outline && <Outline editor={editor} phone={phone} onClose={toggleOutline} />}
        <div className='doc-scroll' onScroll={() => { if (s.picture) rescrolled((n) => n + 1) }} onMouseDown={(e) => { if (e.target === e.currentTarget) editor.commands.focus('end') }}>
          <div className='doc-page' onClick={(e) => { linkClick(e, canEdit, openHref); if (canEdit) clickBelow(e, editor) }} onContextMenu={contextMenu}>
            <ChipContext.Provider value={chipCtx}>
              <DropdownContext.Provider value={dropCtx}>
                <EditorContent editor={editor} />
              </DropdownContext.Provider>
            </ChipContext.Provider>
          </div>
        </div>
        {panelShown && (
          <CommentsPanel
            sheetId={sheetId} members={members} threads={ordered} selected={selThread} draft={draft} canEdit={canEdit} act={actComment}
            showResolved={showResolved} setShowResolved={setShowResolved} onSelect={selectThread}
            onDraftSend={sendDraft} onDraftCancel={() => setDraftRange(null)} onClose={() => { setDraftRange(null); setCommentsPanel(false) }}
          />
        )}
      </div>
      {phone && (draft || phoneThread || commentsList) && (
        <CommentsSheet
          sheetId={sheetId} members={members} threads={ordered} thread={phoneThread ? ordered.find((t) => t.id === phoneThread) : null} draft={draft} canEdit={canEdit} act={actComment}
          showResolved={showResolved} setShowResolved={setShowResolved} onSelect={selectThread}
          onDraftSend={sendDraft} onDraftCancel={() => setDraftRange(null)} onClose={() => { setPhoneThread(null); setCommentsList(false) }}
        />
      )}
      {ctxMenu && <div className='doc-scrim' onMouseDown={() => setCtxMenu(null)} />}
      {ctxMenu && <Menu label='Text' where={{ x: ctxMenu.x, y: ctxMenu.y }} items={ctxMenu.items} onClose={() => setCtxMenu(null)} />}
      {toast && <div className='doc-toast' role='status'>{toast}</div>}
      <footer className='doc-footer' aria-live='polite'>
        <span className='word-count'>{s.words === 1 ? '1 word' : s.words + ' words'}</span>
        <span>{s.chars + (s.chars === 1 ? ' character' : ' characters')}</span>
        <span>{s.charsNoSpaces} without spaces</span>
      </footer>
    </div>
  )
}

// This person's selection as Yjs relative positions (base64), which stay put
// while others edit. Null until the editor is bound to the document.
export function cursorOf (state) {
  const y = ySyncPluginKey.getState(state)
  if (!y || !y.binding || !y.binding.mapping.size) return null
  const { anchor, head } = state.selection
  const enc = (p) => toB64(Y.encodeRelativePosition(absolutePositionToRelativePosition(p, y.type, y.binding.mapping)))
  try { return { anchor: enc(anchor), head: enc(head) } } catch { return null }
}

// The others' cursors, in the shape y-tiptap's cursor plugin reads from a Yjs
// Awareness: a numeric id per device, { user, cursor } with JSON relative
// positions, and a 'change' event. Presence carries the states instead of an
// awareness channel, so this holds no local state of its own.
export function remoteCursors () {
  const states = new Map()
  const ids = new Map() // device -> id
  const listeners = new Set()
  let local = {}
  const decode = (b64) => Y.relativePositionToJSON(Y.decodeRelativePosition(fromB64(b64)))
  return {
    getStates: () => states,
    getLocalState: () => local,
    setLocalStateField: (k, v) => { local = { ...local, [k]: v } },
    on: (e, fn) => { if (e === 'change') listeners.add(fn) },
    off: (e, fn) => { listeners.delete(fn) },
    refresh () { for (const fn of listeners) fn() },
    set (list) {
      states.clear()
      for (const p of list) {
        if (!ids.has(p.key)) ids.set(p.key, -1 - ids.size) // never a Yjs client id
        try {
          states.set(ids.get(p.key), { user: { name: p.name, color: p.color }, cursor: { anchor: decode(p.cursor.anchor), head: decode(p.cursor.head) } })
        } catch {}
      }
      this.refresh()
    }
  }
}

function caret (user) {
  const el = document.createElement('span')
  el.className = 'doc-caret'
  el.style.setProperty('--who', user.color)
  const tag = document.createElement('span')
  tag.className = 'presence-tag'
  tag.textContent = user.name
  el.append('\u2060', tag, '\u2060')
  return el
}

export const RemoteCursors = Extension.create({
  name: 'remoteCursors',
  addOptions: () => ({ others: null }),
  addProseMirrorPlugins () {
    return [yCursorPlugin(this.options.others, {
      cursorBuilder: caret,
      selectionBuilder: (user) => ({ class: 'doc-remote-selection', style: 'background-color: ' + user.color + '40' })
    })]
  }
})

// Alignment, alt text and delete for the selected picture, just above it.
// `link` is the picture's link as textLink gives it, or null.
function PictureBubble ({ editor, picture, link, onLink, onOpen }) {
  const [alt, setAlt] = useState(picture.alt)
  useEffect(() => setAlt(picture.alt), [picture.pos, picture.alt])
  const dom = editor.view.nodeDOM(picture.pos)
  if (!dom || !dom.getBoundingClientRect) return null
  const frame = dom.querySelector('.doc-picture-frame') || dom
  const r = frame.getBoundingClientRect()
  const top = r.top > 120 ? r.top - 48 : Math.min(r.bottom + 8, window.innerHeight - 48)
  const set = (attrs) => editor.chain().setNodeSelection(picture.pos).updateAttributes('image', attrs).setNodeSelection(picture.pos).run()
  const saveAlt = () => { if (alt !== picture.alt) set({ alt: alt.trim() }) }
  const keep = (e) => e.preventDefault()
  return (
    <div className='picture-bubble' role='toolbar' aria-label='Picture' style={{ top, left: r.left + r.width / 2 }}>
      {!picture.inGroup && [['left', 'Align left', TextAlignLeft], ['center', 'Centre', TextAlignCenter], ['right', 'Align right', TextAlignRight]].map(([v, label, Icon]) => (
        <button key={v} title={label} aria-label={label} aria-pressed={picture.align === v} className={'picture-align-' + v + (picture.align === v ? ' on' : '')} onMouseDown={keep} onClick={() => set({ align: v })}><Icon size={18} /></button>
      ))}
      <input
        aria-label='Alt text'
        placeholder='Describe the picture.'
        value={alt}
        onChange={(e) => setAlt(e.target.value)}
        onBlur={saveAlt}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveAlt() } if (e.key === 'Escape') { e.preventDefault(); setAlt(picture.alt); editor.commands.focus() } }}
      />
      <button title={link ? 'Edit link: ' + (link.url || link.missing || link.name) : 'Link'} aria-label={link ? 'Edit link' : 'Link'} aria-pressed={!!link} className={link ? 'on' : ''} onMouseDown={keep} onClick={onLink}><LinkSimple size={18} /></button>
      {link && !link.missing && <button title='Open link' aria-label='Open link' onMouseDown={keep} onClick={onOpen}><ArrowSquareOut size={18} /></button>}
      <CropControls editor={editor} picture={picture} set={set} keep={keep} />
      <button title='Delete the picture' aria-label='Delete the picture' onMouseDown={keep} onClick={() => deletePicture(editor.view, picture.pos)}><Trash size={18} /></button>
    </div>
  )
}

// Crop and zoom for a picture (proposals/2026-12-01-picture-snapping.md);
// Show whole only in a group, where a picture can fill its space: the slider shows the zoom
// as it moves and saves it a moment after it stops, so one zoom is one undo.
function CropControls ({ editor, picture, set, keep }) {
  const [zoom, setZoom] = useState(picture.zoom)
  const timer = useRef(null)
  useEffect(() => setZoom(picture.zoom), [picture.pos, picture.zoom])
  useEffect(() => () => clearTimeout(timer.current), [])
  const whole = picture.inGroup && picture.fit === 'whole'
  const slide = (v) => {
    setZoom(v)
    const img = editor.view.nodeDOM(picture.pos)?.querySelector('.doc-picture-frame img')
    if (img) Object.assign(img.style, cropStyle({ ...editor.state.doc.nodeAt(picture.pos)?.attrs, zoom: v }))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => set({ zoom: v }), 300)
  }
  return (
    <>
      {!whole && (
        <label className='picture-zoom' title='Zoom. Drag inside the picture to move what shows.'>
          <MagnifyingGlass size={16} />
          <input type='range' min='100' max='400' step='5' value={zoom} aria-label='Zoom' onChange={(e) => slide(Number(e.target.value))} />
        </label>
      )}
      {picture.inGroup && <button className={'picture-fit' + (whole ? ' on' : '')} aria-pressed={whole} title={whole ? 'Fill the space (crop the picture)' : 'Show the whole picture'} onMouseDown={keep} onClick={() => set({ fit: whole ? null : 'whole' })}>{whole ? 'Fill space' : 'Show whole'}</button>}
      <button className='picture-crop-reset' title='Reset the crop and zoom' onMouseDown={keep} onClick={() => set({ zoom: null, focusX: null, focusY: null, fit: null })}>Reset</button>
    </>
  )
}

// A page break at the cursor, from the toolbar or the @ menu (the keys run
// the command themselves). Not inside a list, table or quote.
// Columns (proposals/2026-12-08-document-columns.md): One takes the blocks
// back out of their columns, Two and Three set them.
function setColumns (editor, n, toast, done) {
  done()
  const chain = editor.chain().focus()
  if (n === 1) { if (columnsAt(editor.state)) chain.unsetColumns().run(); return }
  if (!chain.setColumns(n).run()) toast('Columns cannot hold a page break or go inside a list, table or quote.')
}

function insertPageBreak (editor, toast) {
  if (!editor.chain().focus().setPageBreak().run()) toast('A page break cannot go inside a list, table or quote.')
}

// The clipboard's text, pasted without its formatting. Read through the app
// (desktop/main.js, mobile/App.js), which needs no permission prompt.
async function pastePlain (editor) {
  const { text } = await call('app:getClipboard')
  if (!text) return
  editor.view.focus()
  editor.view.pasteText(text)
}

// Tab and Shift+Tab, as buttons: deeper in a list, or the paragraph's indent.
function indent (editor) {
  const c = editor.chain().focus()
  if (editor.isActive('taskItem')) c.sinkListItem('taskItem').run()
  else if (editor.isActive('listItem')) c.sinkListItem('listItem').run()
  else c.indent(1).run()
}

function outdent (editor) {
  const c = editor.chain().focus()
  if (editor.isActive('taskItem')) c.liftListItem('taskItem').run()
  else if (editor.isActive('listItem')) c.liftListItem('listItem').run()
  else c.indent(-1).run()
}

// A link for the selection (or the link under the caret), typed inline:
// a web or email address, or another file or a folder picked from the list
// (proposals/2026-10-22-links-to-files.md). `placeOf` names a file or folder
// link (pearLinks.js).
// With `onSet` it sets a picture's link instead (proposals/2026-10-26-picture-links.md).
export function LinkBar ({ editor, initial, files = [], folders = [], placeOf, onClose, onSet }) {
  // `pick` is a file or folder link, kept while the box still shows its name.
  const [pick, setPick] = useState(() => {
    const l = pearLink(initial) && placeOf ? placeOf(pearLink(initial)) : null
    return l && !l.missing ? { text: l.name, link: initial } : null
  })
  const [href, setHref] = useState(pick ? pick.text : initial || '')
  function choose (v) {
    const f = files.find((x) => 'file:' + x.sheetId === v)
    const d = folders.find((x) => 'folder:' + x.id === v)
    if (!f && !d) return
    const name = f ? f.title || untitled(f.kind) : d.name
    setHref(name)
    setPick({ text: name, link: f ? fileLink(f.sheetId) : folderLink(d.id) })
  }
  const has = onSet ? !!initial : editor.isActive('link')
  const full = (url) => pick && url === pick.text ? pick.link : /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : 'https://' + url
  function apply () {
    const url = href.trim()
    if (onSet) { onSet(url ? okLink(full(url)) : null); onClose(); return }
    const c = editor.chain().focus().extendMarkRange('link')
    if (!url) c.unsetLink().run()
    else {
      const link = full(url)
      if (editor.state.selection.empty && !editor.isActive('link')) c.insertContent({ type: 'text', text: pearcalLabel(link) || url, marks: [{ type: 'link', attrs: { href: link } }] }).run()
      else c.setLink({ href: link }).run()
    }
    onClose()
  }
  return (
    <div className='doc-bar link-bar'>
      <LinkSimple size={18} aria-hidden='true' />
      <input
        autoFocus
        aria-label='Link address'
        placeholder='Paste or type a link.'
        value={href}
        onChange={(e) => setHref(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply() } if (e.key === 'Escape') { e.preventDefault(); onClose(); if (editor) editor.commands.focus() } }}
      />
      {(files.length > 0 || folders.length > 0) && (
        <select aria-label='Link to a file or folder' value='' onChange={(e) => choose(e.target.value)}>
          <option value=''>Go to...</option>
          {files.length > 0 && <optgroup label='Files'>{files.map((f) => <option key={f.sheetId} value={'file:' + f.sheetId}>{f.title || untitled(f.kind)}</option>)}</optgroup>}
          {folders.length > 0 && <optgroup label='Folders'>{folders.map((d) => <option key={d.id} value={'folder:' + d.id}>{d.name}</option>)}</optgroup>}
        </select>
      )}
      <div className='doc-bar-buttons'>
        <button className='primary' onClick={apply}>Apply</button>
        {has && <button onClick={() => { if (onSet) onSet(null); else editor.chain().focus().extendMarkRange('link').unsetLink().run(); onClose() }}>Remove</button>}
      </div>
      <button className='icon-button close' aria-label='Close' title='Close' onClick={onClose}><X size={16} /></button>
    </div>
  )
}

// What a link in text points at: { url } for a web or email address (with
// `label` for a PearCal event or day), else { file } or { folder }, named by
// `placeOf`.
export const textLink = (href, placeOf) => placeOf(pearLink(href) || { url: href, label: pearcalLabel(href) })

// The card under the caret when it is in a link, as under a linked cell:
// where it goes, Open, Copy link, and for editors Edit and Remove.
export function TextLinkCard ({ editor, link, canEdit, onOpen, onEdit }) {
  const [at, setAt] = useState(null)
  const [copied, setCopied] = useState(false)
  const href = editor.getAttributes('link').href || ''
  useLayoutEffect(() => {
    function place () {
      if (editor.isDestroyed) return
      let r = null
      try { r = editor.view.coordsAtPos(editor.state.selection.from) } catch {}
      const next = !r || r.bottom < 0 || r.top > window.innerHeight - 20
        ? null
        : { top: Math.round(Math.min(r.bottom + 4, window.innerHeight - 60)), left: Math.round(Math.max(8, Math.min(r.left, window.innerWidth - 320))) }
      setAt((was) => (was && next && was.top === next.top && was.left === next.left) || was === next ? was : next)
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  })
  useEffect(() => setCopied(false), [href])
  if (!at) return null
  const label = link.label || link.url || link.missing || link.name
  async function copy () {
    try { await navigator.clipboard.writeText(href) } catch { await call('app:setClipboard', { text: href }).catch(() => {}) }
    setCopied(true)
  }
  const keep = (e) => e.preventDefault()
  return (
    <div className='link-card' role='group' aria-label='Link' style={at} onMouseDown={keep}>
      <span className='link-card-address' title={label}>{label}</span>
      {!link.missing && <button className='icon-button' title='Open link' aria-label='Open link' onClick={onOpen}><ArrowSquareOut size={16} /></button>}
      <button className='icon-button' title={copied ? 'Copied' : 'Copy link'} aria-label='Copy link' onClick={copy}>{copied ? <Check size={16} /> : <Copy size={16} />}</button>
      {canEdit && <button className='icon-button' title='Edit link' aria-label='Edit link' onClick={onEdit}><PencilSimple size={16} /></button>}
      {canEdit && <button className='icon-button' title='Remove link' aria-label='Remove link' onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}><Trash size={16} /></button>}
    </div>
  )
}

// A click on a link (or a linked picture) opens it for a viewer, or with
// Ctrl (Cmd) held.
export function linkClick (e, canEdit, open) {
  const a = e.target.closest && e.target.closest('a[href], [data-href]')
  if (!a || (canEdit && !e.ctrlKey && !e.metaKey)) return
  e.preventDefault()
  open(a.getAttribute('href') || a.dataset.href)
}

// A press on the empty page under the text puts the cursor at the end. Not
// after dragging over text, which also ends as a click on the page.
function clickBelow (e, editor) {
  const text = editor.view.dom
  if (e.target === text || !e.target.contains(text) || e.clientY <= text.getBoundingClientRect().bottom) return
  if (window.getSelection().isCollapsed) editor.commands.focus('end')
}

function FindBar ({ editor, canEdit, onClose }) {
  const [query, setQuery] = useState('')
  const [by, setBy] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [, redraw] = useState(0)
  useEffect(() => {
    const again = () => redraw((n) => n + 1)
    editor.on('transaction', again)
    return () => editor.off('transaction', again)
  }, [editor])
  useEffect(() => { editor.commands.setFind({ query, matchCase }) }, [editor, query, matchCase])
  const { matches, index } = findKey.getState(editor.state) || { matches: [], index: -1 }
  const keys = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); editor.commands.findStep(e.shiftKey ? -1 : 1) }
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
  }
  return (
    <div className='doc-bar find-bar'>
      <div className='find-row'>
        <input autoFocus aria-label='Find' placeholder='Find' value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={keys} />
        <span className='find-count muted'>{query ? (matches.length ? (index + 1) + ' of ' + matches.length : 'No matches') : ''}</span>
        <button className='icon-button' aria-label='Previous match' title='Previous match' disabled={!matches.length} onClick={() => editor.commands.findStep(-1)}><CaretUp size={16} /></button>
        <button className='icon-button' aria-label='Next match' title='Next match' disabled={!matches.length} onClick={() => editor.commands.findStep(1)}><CaretDown size={16} /></button>
        <label className='check'><input type='checkbox' checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Match case</label>
        <button className='icon-button close' aria-label='Close' title='Close' onClick={onClose}><X size={16} /></button>
      </div>
      {canEdit && (
        <div className='find-row'>
          <input aria-label='Replace with' placeholder='Replace with' value={by} onChange={(e) => setBy(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); editor.commands.replaceMatch(by) } }} />
          <div className='doc-bar-buttons'>
            <button disabled={index < 0} onClick={() => editor.commands.replaceMatch(by)}>Replace</button>
            <button disabled={!matches.length} onClick={() => editor.commands.replaceAll(by)}>Replace all</button>
          </div>
        </div>
      )}
    </div>
  )
}
