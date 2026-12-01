// The portable Windows copy: desktop/dist/win-unpacked zipped as a folder
// named PearOffice, with a file named "portable" beside PearOffice.exe. That
// file makes the app keep its files, settings and cache in "PearOffice Data"
// beside it and write nothing to AppData or the registry (desktop/portable.js).
// Unzip anywhere, a USB drive included, and run PearOffice.exe.
//
// Runs after electron-builder, on Linux (dist-windows.js) and on the Windows VM
// (build-desktop-windows.sh), so it uses JSZip rather than a zip command.
// BUILD_VERSION=<x.y.z> names it as another version, like the installer.
const fs = require('fs')
const path = require('path')
const JSZip = require('jszip')

const root = path.join(__dirname, '..')
const dist = path.join(root, 'desktop', 'dist')
const unpacked = path.join(dist, 'win-unpacked')
if (!fs.existsSync(path.join(unpacked, 'PearOffice.exe'))) throw new Error('no desktop/dist/win-unpacked/PearOffice.exe to zip')
const version = process.env.BUILD_VERSION || require(path.join(root, 'desktop', 'package.json')).version
const out = path.join(dist, 'PearOffice-' + version + '-win-portable.zip')

const zip = new JSZip()
const top = zip.folder('PearOffice')
function add (dir, into) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) add(p, into.folder(e.name))
    else into.file(e.name, fs.createReadStream(p))
  }
}
add(unpacked, top)
top.file('portable', 'This copy of PearOffice is portable: it keeps everything in the PearOffice Data folder beside it.\r\n')

zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 6 } })
  .pipe(fs.createWriteStream(out))
  .on('finish', () => console.log('ok - built desktop/dist/' + path.basename(out)))
  .on('error', (err) => { console.error(err); process.exit(1) })
