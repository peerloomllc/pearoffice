// When a part of the app cannot be drawn, React takes down everything around
// it. A boundary keeps that to the part: a message in its place, and the rest
// of the app goes on. From PearPetal's ErrorBoundary.jsx.

import React, { Component } from 'react'
import { X } from '@phosphor-icons/react'

export class ErrorBoundary extends Component {
  constructor (props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError (error) {
    return { error }
  }

  // Nothing is sent anywhere: the text on screen is how a report reaches us.
  componentDidCatch (error, info) {
    console.error('[pearoffice] could not draw', error, info && info.componentStack)
  }

  // `retry`: something that changes when there is new data to try with.
  componentDidUpdate (prev) {
    if (this.state.error && prev.retry !== this.props.retry) this.setState({ error: null })
  }

  render () {
    const { error } = this.state
    const { onClose, children } = this.props
    if (!error) return children
    const detail = String(error.message || error).slice(0, 300)
    const text = 'Nothing was deleted. If it keeps happening, restart PearOffice, or send us the text below and we will fix it.'
    const again = () => this.setState({ error: null })
    if (onClose) {
      return (
        <div className='panel-backdrop' onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
          <section className='panel not-shown' role='alertdialog' aria-label='This could not be shown'>
            <header>
              <h2>This could not be shown</h2>
              <button className='close' aria-label='Close' onClick={onClose}><X size={18} /></button>
            </header>
            <p>{text}</p>
            <p className='small not-shown-detail'>{detail}</p>
            <div className='row equal'>
              <button onClick={onClose}>Close</button>
              <button className='primary' onClick={again}>Try again</button>
            </div>
          </section>
        </div>
      )
    }
    return (
      <div className='empty not-shown' role='alert'>
        <h1>This could not be shown</h1>
        <p>{text}</p>
        <p className='small not-shown-detail'>{detail}</p>
        <button className='new-sheet big' onClick={again}>Try again</button>
      </div>
    )
  }
}

// A panel with a boundary of its own; it must take onClose.
export function guarded (Panel) {
  return function Guarded (props) {
    return <ErrorBoundary onClose={props.onClose}><Panel {...props} /></ErrorBoundary>
  }
}
