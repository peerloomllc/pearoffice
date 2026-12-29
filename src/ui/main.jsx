import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.jsx'
import { Audience } from './slides/Present.jsx'
import { FileWindow } from './FileWindow.jsx'
import { applyTheme } from './theme.js'
import { applyToolbar } from './prefs.js'
import { followSpellcheck } from './spellcheck.js'
import { FONT_CSS } from './fonts.js'
import { ErrorBoundary } from './ErrorBoundary.jsx'
import { UnlessCopied } from './Copied.jsx'
import { EngineStopped } from './EngineStopped.jsx'

// The suite font, before first paint.
const fontStyle = document.createElement('style')
fontStyle.textContent = FONT_CSS
document.head.appendChild(fontStyle)

// The desktop's second window during a slide show (desktop/main.js) loads
// this page with ?audience=<deck id>&slide=<slide id>.
const query = new URLSearchParams(window.location.search)
const audience = query.get('audience')

// A file in a window of its own loads it with ?file=<id>
// (proposals/2026-10-26-file-windows.md).
const fileId = query.get('file')
if (fileId) { applyTheme(); applyToolbar() }

followSpellcheck()
createRoot(document.getElementById('root')).render(<ErrorBoundary>{audience ? <Audience sheetId={audience} startId={query.get('slide') || null} /> : fileId ? <FileWindow fileId={fileId} /> : <UnlessCopied><App /></UnlessCopied>}<EngineStopped /></ErrorBoundary>)
