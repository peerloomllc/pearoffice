// A waiting data folder move (desktop/data-folder.js), run by a start of its
// own: Electron keeps its files in a temporary folder, out of both data
// folders, the move runs, and a small window shows how far it has got when it
// takes longer than a moment. Then PearOffice starts again on the folder the
// move left it in, told how it went (--pearoffice-move=ok or the error), and
// lets go of the move lock so a launch that waited goes on.
const SHOW_AFTER_MS = 800

const MB = 1024 * 1024
const size = (n) => n >= 1024 * MB ? (n / (1024 * MB)).toFixed(1) + ' GB' : Math.round(n / MB) + ' MB'
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

// The window's page, in the app's colours, light or dark as the system is.
function page (to) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>PearOffice</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
:root { --paper: #f7f7f4; --ink: #1f2420; --muted: #6b716b; --line: #e2e3dd; --pear: #5b8c3a; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --paper: #171a17; --ink: #e6e8e3; --muted: #9aa198; --line: #2d322c; --pear: #8bc061; } }
html, body { margin: 0; height: 100%; background: var(--paper); color: var(--ink); font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; user-select: none; cursor: default; }
body { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 0 28px; box-sizing: border-box; gap: 10px; }
h1 { font-size: 18px; font-weight: 600; margin: 0; }
p { margin: 0; font-size: 13px; color: var(--muted); }
.to { overflow-wrap: anywhere; }
.bar { width: 100%; height: 8px; border-radius: 4px; background: var(--line); overflow: hidden; margin-top: 6px; }
.fill { height: 100%; width: 0; background: var(--pear); transition: width 0.2s; }
</style></head><body>
<h1>Moving your data</h1>
<p class="to">To ${esc(to)}</p>
<div class="bar" role="progressbar" aria-label="Moving your data" aria-valuemin="0" aria-valuemax="100"><div class="fill" id="fill"></div></div>
<p id="count">Starting...</p>
<p>PearOffice opens when it is done. Keep the computer on until then.</p>
<script>
window.progress = (pct, text) => {
  document.getElementById('fill').style.width = pct + '%'
  document.querySelector('.bar').setAttribute('aria-valuenow', String(pct))
  document.getElementById('count').textContent = text
}
</script></body></html>`
}

function run ({ app, BrowserWindow, move, unlock, pointerFile, defaultRoot, icon, finishMove }) {
  let win = null
  let last = { bytes: 0, total: 0 }
  let sent = 0
  const draw = () => {
    if (!win || win.isDestroyed()) return
    const pct = last.total ? Math.min(100, Math.floor(last.bytes * 100 / last.total)) : 0
    const text = size(last.bytes) + ' of ' + size(last.total)
    win.webContents.executeJavaScript('window.progress && window.progress(' + pct + ', ' + JSON.stringify(text) + ')').catch(() => {})
  }
  const onProgress = (p) => {
    last = p
    const now = Date.now()
    if (now - sent >= 200) { sent = now; draw() }
  }
  // Closing it, or quitting, would stop the move halfway.
  app.on('before-quit', (e) => e.preventDefault())
  app.on('window-all-closed', () => {})

  app.whenReady().then(async () => {
    const timer = setTimeout(() => {
      win = new BrowserWindow({
        width: 460,
        height: 230,
        resizable: false,
        maximizable: false,
        fullscreenable: false,
        closable: false,
        title: 'PearOffice',
        icon,
        show: false,
        autoHideMenuBar: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true }
      })
      win.removeMenu()
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      win.webContents.on('will-navigate', (e) => e.preventDefault())
      win.once('ready-to-show', () => { win.show(); draw() })
      win.webContents.once('did-finish-load', draw)
      win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page(move.path)))
    }, SHOW_AFTER_MS)

    let r
    try {
      r = await finishMove(move, { pointerFile, defaultRoot, onProgress })
    } catch (err) {
      r = { moveError: err.message }
    }
    clearTimeout(timer)
    const args = process.argv.slice(1).filter((a) => !String(a).startsWith('--pearoffice-move='))
    args.push('--pearoffice-move=' + (r.moved ? 'ok' : encodeURIComponent(r.moveError || 'unknown error')))
    app.relaunch({ args })
    unlock()
    app.exit(0)
  })
}

// How the move the last start ran went, from its argument: { moved } or
// { moveError }, or null.
function moveResult (argv) {
  const a = argv.find((x) => String(x).startsWith('--pearoffice-move='))
  if (!a) return null
  const v = decodeURIComponent(a.slice('--pearoffice-move='.length))
  return v === 'ok' ? { moved: true } : { moveError: v }
}

module.exports = { run, moveResult, page }
