// A page for a PDF or the printer, sent to the shell (app:savePdf, app:print).
// It carries its pictures and fonts, so its policy lets it load nothing else.

import { call } from './bridge.js'

const POLICY = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'"

export const withPolicy = (html) => html.replace('<head>', () => '<head><meta http-equiv="Content-Security-Policy" content="' + POLICY + '">')

// how: 'print' (the desktop's print dialog) or 'pdf'.
export const printPage = (how, { html, ...more }) => call(how === 'print' ? 'app:print' : 'app:savePdf', { html: withPolicy(html), ...more })
