// Works out every formula of test/fixtures/variations.js with LibreOffice and
// writes the answers PearOffice agrees with to test/fixtures/variations.json.
// The others are listed: each is a fault, or a place where PearOffice follows
// Excel instead (test/basic-functions.test.js has Excel's answers).
//
//   node scripts/variation-expectations.js [part of a formula to list]
//
// Needs `soffice` (LibreOffice).

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const XLSX = require('xlsx')
const { cells, variations, runVariations, same } = require('../test/fixtures/variations')
const { xlfn } = require('./xlfn')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearoffice-var-'))
const formulas = variations()
const ws = { '!ref': 'A1:BH' + formulas.length }
for (const [a1, v] of Object.entries(cells)) {
  if (v[0] === '=') ws[a1] = { t: 'n', f: v.slice(1) }
  else if (v[0] === "'") ws[a1] = { t: 's', v: v.slice(1) }
  else if (v === 'TRUE' || v === 'FALSE') ws[a1] = { t: 'b', v: v === 'TRUE' }
  else ws[a1] = isNaN(v) ? { t: 's', v } : { t: 'n', v: Number(v) }
}
formulas.forEach((f, i) => { ws['BH' + (i + 1)] = { t: 'n', f: xlfn(f.slice(1)) } })
const book = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(book, ws, 'Sheet1')
XLSX.writeFile(book, path.join(dir, 'in.xlsx'))
execFileSync('soffice', ['--headless', '--norestore', '-env:UserInstallation=file://' + path.join(dir, 'profile'), '--convert-to', 'ods', '--outdir', path.join(dir, 'out'), path.join(dir, 'in.xlsx')], { stdio: 'ignore' })
const sheet = XLSX.readFile(path.join(dir, 'out', 'in.ods')).Sheets.Sheet1
fs.rmSync(dir, { recursive: true })

const ours = runVariations(formulas)
const agreed = []
const differ = []
formulas.forEach((f, i) => {
  const c = sheet['BH' + (i + 1)]
  const theirs = !c || c.t === 'z' ? null : c.t === 'e' ? c.w || '#ERR' : c.v
  // LibreOffice shows an empty cell as 0, PearOffice as nothing.
  if (same(ours[f], theirs) || (ours[f] === null && theirs === 0)) agreed.push([f, ours[f] === null ? null : typeof theirs === 'number' ? Number(theirs.toPrecision(12)) : theirs])
  else differ.push(f + '  PearOffice ' + ours[f] + '  LibreOffice ' + theirs)
})
fs.writeFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'variations.json'), '{\n' + agreed.map(([f, v]) => JSON.stringify(f) + ':' + JSON.stringify(v)).join(',\n') + '\n}\n')
console.log(agreed.length + ' of ' + formulas.length + ' agree')
for (const line of differ) if (!process.argv[2] || line.includes(process.argv[2])) console.log(line)
