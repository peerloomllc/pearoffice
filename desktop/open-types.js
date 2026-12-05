// The office files PearOffice offers to open on a computer: the types the
// phones take (app.json). The same list is in package.json (macOS document
// types, Linux MimeType) and build/installer.nsh (Windows); test/open-types.test.js
// keeps the three in step. A file arrives as an argument or macOS open-file
// (main.js fileIn).
const fs = require('node:fs')
const path = require('node:path')
const { fileURLToPath } = require('node:url')

const OPEN_TYPES = [
  { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'Spreadsheet' },
  { ext: 'xls', mime: 'application/vnd.ms-excel', kind: 'Spreadsheet' },
  { ext: 'ods', mime: 'application/vnd.oasis.opendocument.spreadsheet', kind: 'Spreadsheet' },
  { ext: 'csv', mime: 'text/csv', kind: 'Spreadsheet' },
  { ext: 'tsv', mime: 'text/tab-separated-values', kind: 'Spreadsheet' },
  { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'Document' },
  { ext: 'odt', mime: 'application/vnd.oasis.opendocument.text', kind: 'Document' },
  { ext: 'md', mime: 'text/markdown', kind: 'Document' },
  { ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'Presentation' },
  { ext: 'odp', mime: 'application/vnd.oasis.opendocument.presentation', kind: 'Presentation' },
  { ext: 'pdf', mime: 'application/pdf', kind: 'PDF' }
]

// The first plain argument that is a file, as an absolute path. Flags,
// pearoffice:// links and folders (a dev run's app folder) are skipped.
// Linux file managers may pass file:// addresses (%U in the menu entry).
function fileIn (argv) {
  for (const a of argv || []) {
    if (typeof a !== 'string' || !a || a.startsWith('-') || a.startsWith('pearoffice://')) continue
    let file = a
    if (a.startsWith('file://')) { try { file = fileURLToPath(a) } catch { continue } }
    try { if (fs.statSync(file).isFile()) return path.resolve(file) } catch {}
  }
  return null
}

module.exports = { OPEN_TYPES, fileIn }
