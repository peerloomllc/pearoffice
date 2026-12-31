import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { X } from '@phosphor-icons/react'
import { FUNCTIONS, search } from '../../sheet/formula/catalog.js'
import { analyze, helpFor, insertFunction, canPoint, pointFunction, canAddArg, closeParens, refText } from '../../sheet/formula/help.js'

export { analyze, helpFor, insertFunction, canPoint, pointFunction, canAddArg, closeParens, refText }

function Args ({ args, current }) {
  if (!args) return <span className='args'>()</span>
  const parts = args.split(', ')
  const last = parts.length - 1
  const at = current > last && /\.\.\./.test(parts[last]) ? last : current
  return (
    <span className='args'>
      ({parts.map((p, i) => <span key={i}>{i ? ', ' : ''}{i === at ? <b>{p}</b> : p}</span>)})
    </span>
  )
}

// Searchable Insert function picker opened from the toolbar, the formula bar's
// fx button or the cell context menu.
export function FunctionPicker ({ onPick, onClose }) {
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [selected, setSelected] = useState(0)
  const listRef = useRef(null)

  const items = useMemo(() => search(query, { all: showAll, limit: 80 }), [query, showAll])

  useEffect(() => { setSelected(0) }, [query, showAll])

  useEffect(() => {
    const el = listRef.current && listRef.current.children[selected]
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' })
  }, [selected])

  function onKeyDown (e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return }
    if (!items.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setSelected((i) => (i + 1) % items.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSelected((i) => (i - 1 + items.length) % items.length) }
    else if (e.key === 'Enter') { e.preventDefault(); onPick(items[Math.min(selected, items.length - 1)].name) }
  }

  return (
    <div className='panel-backdrop' onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className='panel function-picker' role='dialog' aria-label='Insert function'>
        <header>
          <h2>Insert function</h2>
          <button className='close' aria-label='Close' onClick={onClose}><X size={18} /></button>
        </header>
        <input
          className='fp-search'
          aria-label='Search functions'
          placeholder='Search by name or description (e.g. SUM, average, date)...'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          autoFocus
        />
        {!query.trim() && (
          <div className='fp-tabs' role='tablist'>
            <button type='button' role='tab' aria-selected={!showAll} className={!showAll ? 'on' : ''} onClick={() => setShowAll(false)}>Common</button>
            <button type='button' role='tab' aria-selected={showAll} className={showAll ? 'on' : ''} onClick={() => setShowAll(true)}>All ({FUNCTIONS.length})</button>
          </div>
        )}
        <div ref={listRef} className='fp-list' role='listbox' aria-label='Functions'>
          {items.length === 0
            ? <p className='muted small center-text fp-empty'>No matching functions.</p>
            : items.map((f, i) => (
              <button
                key={f.name}
                type='button'
                role='option'
                aria-selected={i === selected}
                className={'fp-item' + (i === selected ? ' on' : '')}
                onMouseEnter={() => setSelected(i)}
                onClick={() => onPick(f.name)}
              >
                <div><span className='fname'>{f.name}</span><Args args={f.args} current={-1} /></div>
                <div className='about'>{f.about}</div>
              </button>
            ))}
        </div>
      </section>
    </div>
  )
}

// The help panel, placed under the input being edited (above it when there is
// no room, as with a phone keyboard open).
export function FormulaHelp ({ help, selected, onPick, anchor }) {
  const [pos, setPos] = useState(null)
  useLayoutEffect(() => {
    if (!anchor) return setPos(null)
    const r = anchor.getBoundingClientRect()
    const vh = window.visualViewport ? window.visualViewport.height * window.visualViewport.scale : window.innerHeight
    const below = r.bottom + 4
    const room = vh - below
    setPos(room < 180 ? { left: Math.max(4, r.left), bottom: vh - r.top + 4 } : { left: Math.max(4, r.left), top: below })
  }, [anchor, help])
  if (!help || !pos) return null
  return (
    <div className='formula-help' style={pos} role='listbox' aria-label='Formula help' onMouseDown={(e) => e.preventDefault()}>
      {help.list && help.list.map((f, i) => (
        <div
          key={f.name}
          role='option'
          aria-selected={i === selected}
          className={'fh-item' + (i === selected ? ' on' : '')}
          onClick={() => onPick(f.name)}
        >
          <div><span className='fname'>{f.name}</span>{!f.isName && <Args args={f.args} current={-1} />}</div>
          <div className='about'>{f.about}</div>
        </div>
      ))}
      {help.signature && (
        <div className='fh-item sig'>
          <div><span className='fname'>{help.signature.name}</span><Args args={help.signature.args} current={help.arg} /></div>
          <div className='about'>{help.signature.about}</div>
        </div>
      )}
    </div>
  )
}
