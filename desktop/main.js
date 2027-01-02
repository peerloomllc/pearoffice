// PearOffice desktop: Electron main process. Starts the shared Bare worklet
// (the same bundle the phones will run), opens the window and relays calls and
// events between the UI and the worklet. See proposal section 9.

const { app, BrowserWindow, Tray, Menu, ipcMain, shell, clipboard, dialog, nativeImage, screen, session } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { Engine } = require('./engine')
const { SeederProcess } = require('./seeder-process')
const { resolvePaths } = require('./paths')
const { createLoginItem } = require('./login')
const { startUpdates } = require('./updates')
const { installMenuEntry, shouldInstallMenuEntry } = require('./appimage')
const { createFileWindows } = require('./file-windows')
const { createMainPlace } = require('./main-window')
const spelling = require('./spellcheck')
const { urlKind, openUrl } = require('./open-url')
const { portableRoot, usePortableRoot } = require('./portable')
const { fileIn } = require('./open-types')
const dataFolder = require('./data-folder')
const moving = require('./moving')

const SMOKE = !!process.env.PEAROFFICE_SMOKE

// A copy given its own data folder (npm run desktop, the smoke test) keeps
// Electron's files there too: the page's storage (zoom, theme), so one smoke
// run cannot leave settings for the next, and the single-instance lock, so
// a dev copy runs beside an installed PearOffice instead of handing over to
// it.
if (process.env.PEAROFFICE_DATA) app.setPath('userData', path.join(process.env.PEAROFFICE_DATA, 'electron'))

// A portable copy (desktop/portable.js) keeps everything beside its exe.
const PORTABLE = !SMOKE && !process.env.PEAROFFICE_DATA ? portableRoot({ app }) : null
if (PORTABLE) usePortableRoot(app, PORTABLE)

// An installed copy on Windows can keep its data in a folder you choose
// (desktop/data-folder.js, proposals/2026-12-01-data-folder.md). A waiting
// move runs in a start of its own (desktop/moving.js), before anything opens
// the old folder, with Electron's files kept in a temporary folder; that
// start then starts PearOffice again.
// PEAROFFICE_DATA_FOLDER_ANY=1 turns it on elsewhere, for testing.
const DATA_FOLDER_ON = !SMOKE && !process.env.PEAROFFICE_DATA && !PORTABLE &&
  ((process.platform === 'win32' && app.isPackaged) || process.env.PEAROFFICE_DATA_FOLDER_ANY === '1')
const DEFAULT_ROOT = app.getPath('userData')
const POINTER = DATA_FOLDER_ON ? dataFolder.pointerPath(app.getPath('appData')) : null
const DATA_ROOT = DATA_FOLDER_ON ? dataFolder.resolveDataRoot({ pointerFile: POINTER, defaultRoot: DEFAULT_ROOT }) : { root: DEFAULT_ROOT }
const MOVING = DATA_ROOT.pending ? DATA_ROOT : null
if (MOVING) dataFolder.useDataRoot(app, path.join(require('node:os').tmpdir(), 'pearoffice-moving'))
else if (DATA_FOLDER_ON && !DATA_ROOT.missing && !dataFolder.same(DATA_ROOT.root, DEFAULT_ROOT)) dataFolder.useDataRoot(app, DATA_ROOT.root)
// How the move the start before this one ran went (Settings shows it).
if (DATA_FOLDER_ON && !MOVING) Object.assign(DATA_ROOT, moving.moveResult(process.argv) || {})

// One running copy per data folder: the worklet holds a lock on its store. A
// start that moves holds the move lock instead; later launches wait for it.
if (!SMOKE && !MOVING && !app.requestSingleInstanceLock()) app.exit(0)

// pearoffice:// invite links open the app. Registration only makes sense for an
// installed copy; a dev checkout still handles links passed on the command line.
// An AppImage first adds its own menu entry, which the link handler and the
// taskbar icon both need.
const ICON = path.join(__dirname, 'build', 'icon.png')
// The macOS menu bar wants a one-colour template image, which it draws
// black or white to match the bar; @2x is picked up beside it.
const TRAY_MAC = path.join(__dirname, 'build', 'trayTemplate.png')
if (shouldInstallMenuEntry({ portable: !!PORTABLE, moving: !!MOVING })) {
  try { installMenuEntry({ appImage: process.env.APPIMAGE, image: nativeImage.createFromPath(ICON) }) } catch (err) { console.error('[pearoffice] menu entry', err.message) }
}
if (app.isPackaged && !PORTABLE) app.setAsDefaultProtocolClient('pearoffice')
if (MOVING) moving.run({ app, BrowserWindow, move: MOVING.pending, unlock: MOVING.unlock, pointerFile: POINTER, defaultRoot: DEFAULT_ROOT, icon: ICON, finishMove: dataFolder.finishMove })

let pendingLink = linkIn(process.argv)

// A file PearOffice was asked to open: "Open with" or a default app
// (build/installer.nsh on Windows, package.json on macOS and Linux,
// open-types.js), a file dropped on the exe, macOS open-file. The page
// takes it with app:takeFile and imports it, as Android's Open with does.
// The first plain argument that is a file; flags, links and the app folder
// (a dev run) are skipped.
// A dev run's second argument is the app itself.
const ARGS_FROM = app.isPackaged ? 1 : 2
let pendingFile = SMOKE ? null : fileIn(process.argv.slice(ARGS_FROM))
const MAX_OPEN_BYTES = 100 * 1024 * 1024
const MAX_DATA_URL = 1900000 // Chromium refuses a page address over 2 MB

function sendFile (file) {
  if (!file) return
  pendingFile = file
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('worklet:event', { name: 'app:openFile', data: {} })
}

// { name, base64 } for importPicked (src/ui/sheet/xlsx.js), or { error }.
function takeFile () {
  const file = pendingFile
  pendingFile = null
  if (!file) return null
  try {
    if (fs.statSync(file).size > MAX_OPEN_BYTES) return { error: 'It is larger than 100 MB.' }
    return { name: path.basename(file), base64: fs.readFileSync(file).toString('base64') }
  } catch (err) {
    return { error: 'It could not be read (' + (err.code || err.message) + ').' }
  }
}

function linkIn (argv) {
  return (argv || []).find((a) => typeof a === 'string' && a.startsWith('pearoffice://')) || null
}

function sendLink (url) {
  if (!url) return
  pendingLink = url
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('worklet:event', { name: 'app:deeplink', data: { url } })
}

const paths = resolvePaths({ packaged: app.isPackaged, resourcesPath: process.resourcesPath })
const dataDir = process.env.PEAROFFICE_DATA || (PORTABLE ? path.join(PORTABLE, 'data') : path.join(app.getPath('userData'), 'data'))

let win = null
let worklet = null
let quitting = false
let tray = null
// A smoke run must not touch the real login items.
const loginItem = createLoginItem({ app, autostartDir: SMOKE ? path.join(dataDir, 'autostart') : null, fake: SMOKE })

// Desktop-only settings, kept next to the data (not in the sheets).
const settingsFile = path.join(dataDir, 'desktop-settings.json')
const DEFAULTS = { keepOnline: false, runSeeder: false, startAtLogin: false }
function readSettings () {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) } } catch { return { ...DEFAULTS } }
}
// The tray (and hide-on-close) is on while either keeps the app running.
const stayRunning = () => settings.keepOnline || settings.runSeeder
let settings = readSettings()
// Make the system's login entry match the setting. Runs on every start too,
// so a reinstalled or moved app points the entry at itself again.
function syncLoginItem () {
  // Starting at login only makes sense while PearOffice stays running.
  if (!stayRunning() || PORTABLE) settings.startAtLogin = false
  try {
    if (settings.startAtLogin) loginItem.setEnabled(true)
    else if (loginItem.isEnabled()) loginItem.setEnabled(false)
  } catch (err) {
    log('login item failed:', err.message)
    settings.startAtLogin = loginItem.isEnabled()
  }
}
function writeSettings (patch) {
  settings = { ...settings, ...patch }
  syncLoginItem()
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true })
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2))
  if (stayRunning()) createTray()
  else if (tray) { tray.destroy(); tray = null }
  if (settings.runSeeder) startSeeder().catch((err) => log('seeder failed to start:', err.message))
  else stopSeeder()
}

// "Run a seeder on this computer": the blind seeder as its own process.
let seeder = null
function startSeeder () {
  if (seeder && seeder.running) return Promise.resolve()
  seeder = new SeederProcess({
    barePath: paths.bare,
    bundlePath: paths.seeder,
    dataDir: path.join(dataDir, 'seeder'),
    onLog: (kind, text) => log(kind, text)
  })
  return seeder.start()
}
function stopSeeder () {
  if (seeder) { const s = seeder; seeder = null; return s.stop() }
}

function showWindow () {
  if (!win || win.isDestroyed()) return
  win.show()
  win.focus()
}

// "Keep my sheets online" (proposal section 8): with it on, closing the
// window hides it and PearOffice keeps syncing from the tray.
function createTray () {
  if (tray && !tray.isDestroyed()) return
  try {
    tray = new Tray(process.platform === 'darwin' ? TRAY_MAC : ICON)
  } catch (err) {
    log('tray failed:', err.message)
    return
  }
  tray.setToolTip('PearOffice is running')
  setTrayMenu()
  tray.on('click', showWindow)
}

// "Update to 0.2.0" appears when a newer release is out.
function setTrayMenu () {
  if (!tray || tray.isDestroyed()) return
  const u = updates && updates.state().update
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open PearOffice', click: showWindow },
    ...(u && u.available ? [{ label: (PORTABLE ? 'Download ' : 'Update to ') + u.latest, click: () => { if (PORTABLE) { if (u.htmlUrl) shell.openExternal(u.htmlUrl) } else updates.apply(); showWindow() } }] : []),
    { type: 'separator' },
    { label: 'Quit PearOffice', click: () => app.quit() }
  ]))
}

let updates = null

function log (...args) {
  if (!app.isPackaged || SMOKE || process.env.PEAROFFICE_DEBUG) console.log('[pearoffice]', ...args)
}

function startWorklet () {
  worklet = new Engine({
    barePath: paths.bare,
    bundlePath: paths.bundle,
    dataDir,
    onLog: (kind, text) => log(kind, text.trimEnd()),
    stuckAfter: SMOKE && Number(process.env.PEAROFFICE_SMOKE_STUCK_AFTER)
  })
  // Events go to every window: the audience window of a slide show keeps
  // its own copy of the deck too.
  let restartingUnlinked = false
  worklet.on('event', (msg) => {
    if (msg && msg.name === 'app:unlinked') {
      if (restartingUnlinked || quitting) return
      restartingUnlinked = true
      sendAll(msg)
      ;(async () => {
        try {
          await worklet.stop()
          await startWorklet()
          fileWindows.closeAll()
          if (win && !win.isDestroyed()) win.webContents.reload()
        } catch (err) { log('restart after unlink failed', err && err.message) }
      })()
      return
    }
    sendAll(msg)
  })
  // The windows are locked while it starts again (src/ui/EngineStopped.jsx).
  worklet.on('state', (state) => {
    log('sync engine', state.state, state.error || '')
    if (!quitting) sendAll({ name: 'engine:state', data: state })
    // A file it could not finish: the main window says so (src/ui/StuckFile.jsx).
    if (state.stuck && fileWindows.ids().includes(state.stuck)) { fileWindows.gone(state.stuck); showWindow() }
  })
  return worklet.start()
}

function sendTo (w, msg) {
  if (w && !w.isDestroyed()) w.webContents.send('worklet:event', msg)
}
function sendAll (msg) {
  sendTo(win, msg)
  sendTo(audience, msg)
  for (const w of fileWindows.all()) sendTo(w, msg)
}

// Files in their own windows (proposals/2026-10-26-file-windows.md). The
// main window is told which files have one, so it brings that window
// forward instead of opening the file itself.
const fileWindows = createFileWindows({
  BrowserWindow,
  screen,
  uiFile: paths.ui,
  dataDir,
  preload: path.join(__dirname, 'preload.js'),
  icon: process.platform === 'linux' ? ICON : undefined,
  smoke: SMOKE,
  guard: (w) => guard(w),
  mainWindow: () => win,
  isQuitting: () => quitting,
  onChange: () => sendTo(win, { name: 'app:windows', data: { ids: fileWindows.ids() } }),
  log
})

// --- slide shows (src/ui/slides/Present.jsx) ---------------------------------
// With one display the main window goes full screen. With two or more, a
// second window shows the slides full screen on another display and the main
// window becomes the presenter view; the presenter sends app:presentGo and
// this relays it to the audience window, which sends its keys and clicks
// back as app:presentInput. Ending the show in either window, or closing
// either, closes the audience window and tells the main window
// (app:presentEnded). PEAROFFICE_FAKE_DISPLAYS=1 or 2 pretends there are
// that many displays, for the smoke test.

let audience = null
let presenting = false
let wasFullScreen = false
let presenter = null // the window the show was started from

function otherDisplay () {
  const here = screen.getDisplayMatching(presenter.getBounds())
  const fake = SMOKE && Number(process.env.PEAROFFICE_FAKE_DISPLAYS)
  if (fake) return fake >= 2 ? { bounds: { ...here.bounds, x: here.bounds.x + here.bounds.width } } : null
  return screen.getAllDisplays().find((d) => d.id !== here.id) || null
}

function presentStart ({ sheetId, slideId }, from = win) {
  presentEnd({ quiet: true })
  presenter = from && !from.isDestroyed() ? from : win
  if (!presenter || presenter.isDestroyed()) return { mode: 'single' }
  presenting = true
  const other = otherDisplay()
  if (!other) {
    wasFullScreen = presenter.isFullScreen()
    if (!SMOKE && !wasFullScreen) presenter.setFullScreen(true)
    return { mode: 'single' }
  }
  const b = other.bounds
  const show = audience = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    show: false,
    frame: false,
    title: 'PearOffice slide show',
    icon: process.platform === 'linux' ? ICON : undefined,
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      offscreen: SMOKE
    }
  })
  show.removeMenu()
  show.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  show.webContents.on('will-navigate', (e) => e.preventDefault())
  show.once('ready-to-show', () => {
    if (SMOKE || show.isDestroyed()) return
    show.show()
    show.setFullScreen(true)
    // Keys stay with the presenter view.
    if (presenter && !presenter.isDestroyed()) presenter.focus()
  })
  show.on('closed', () => {
    if (audience === show) audience = null
    if (presenting) presentEnd()
  })
  show.loadFile(paths.ui, { query: { audience: String(sheetId || ''), slide: String(slideId || '') } })
  return { mode: 'presenter' }
}

function presentEnd ({ quiet = false } = {}) {
  const was = presenting
  presenting = false
  const show = audience
  audience = null
  if (show && !show.isDestroyed()) show.close()
  const p = presenter || win
  if (p && !p.isDestroyed() && p.isFullScreen() && !wasFullScreen) p.setFullScreen(false)
  wasFullScreen = false
  if (was && !quiet) sendTo(p, { name: 'app:presentEnded', data: {} })
  return { ok: true }
}

ipcMain.handle('worklet:call', async (e, method, args) => {
  const sender = BrowserWindow.fromWebContents(e.sender) || win
  if (method === 'app:presentStart') return presentStart(args || {}, sender)
  if (method === 'app:presentEnd') return presentEnd()
  if (method === 'app:presentGo') { sendTo(audience, { name: 'app:presentGo', data: { slideId: String((args && args.slideId) || ''), blank: (args && args.blank) || null } }); return { ok: true } }
  if (method === 'app:presentInput') { sendTo(presenter || win, { name: 'app:presentInput', data: { key: String((args && args.key) || '') } }); return { ok: true } }
  // Is a show on, and in which window (the smoke test asks).
  if (method === 'app:presentState') return { presenting, audience: !!(audience && !audience.isDestroyed()), fullScreen: !!((presenter || win) && !(presenter || win).isDestroyed() && (presenter || win).isFullScreen()) }
  // Files in their own windows (proposals/2026-10-26-file-windows.md).
  if (method === 'app:openWindow') { const w = fileWindows.openWindow(String((args && args.sheetId) || '')); return { ok: !!w } }
  if (method === 'app:windows') return { ids: fileWindows.ids() }
  // Does this file have a window? Then bring it forward.
  if (method === 'app:windowFor') { const id = String((args && args.sheetId) || ''); const has = fileWindows.ids().includes(id); if (has) fileWindows.openWindow(id); return { open: has } }
  // From a file window: open a file or folder in the main window.
  if (method === 'app:openInMain') {
    if (!win || win.isDestroyed()) return { ok: false }
    const id = String((args && (args.sheetId || args.folderId)) || '')
    if (args && args.sheetId && fileWindows.ids().includes(id)) { fileWindows.openWindow(id); return { ok: true } }
    sendTo(win, { name: args && args.sheetId ? 'app:openFile' : 'app:openFolder', data: { id } })
    showWindow()
    return { ok: true }
  }
  if (method === 'app:windowMoved') { fileWindows.moved(String((args && args.from) || ''), String((args && args.to) || '')); return { ok: true } }
  // The smoke test's restart; offScreen puts the first window off every screen.
  if (SMOKE && method === 'app:smokeReopenWindows') {
    await fileWindows.reopen(args && args.offScreen ? (list) => list.map((x, i) => (i === 0 ? { ...x, bounds: { ...x.bounds, x: -20000, y: -20000 } } : x)) : undefined)
    return { ids: fileWindows.ids() }
  }
  if (method === 'app:windowGone') { const id = fileWindows.idOf(sender); if (id) fileWindows.gone(id); return { ok: true } }
  // The UI asks for a link that arrived before it was listening.
  if (method === 'app:takeLink') { const url = pendingLink; pendingLink = null; return { url } }
  // The cell menu's Cut, Copy and Paste.
  // This Electron's clipboard calls return promises.
  if (method === 'app:setClipboard') { await clipboard.writeText(String((args && args.text) || '')); return { ok: true } }
  if (method === 'app:getClipboard') return { text: String((await clipboard.readText()) || '') }
  if (method === 'app:clipboardPicture') return clipboardPicture()
  // A tab as PDF or on paper: the UI sends a printable page. A4 unless it
  // sends paper: 'letter' (a document's page size) or pageSize ({ width,
  // height } in inches, no margins: a deck's slides).
  if (method === 'app:savePdf' || method === 'app:print') {
    const page = new BrowserWindow({ show: false, webPreferences: { javascript: false } })
    const ps = args && args.pageSize
    const size = ps && [ps.width, ps.height].every((n) => Number.isFinite(n) && n >= 1 && n <= 100) ? { width: ps.width, height: ps.height } : null
    const paper = args && args.paper === 'letter' ? 'Letter' : 'A4'
    try {
      const url = 'data:text/html;charset=utf-8,' + encodeURIComponent(String((args && args.html) || ''))
      if (url.length < MAX_DATA_URL) await page.loadURL(url)
      else {
        // Too long for a URL (added fonts, many pictures): a file only this
        // user can read, gone once the page is loaded.
        const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'pearoffice-print-'))
        try {
          fs.writeFileSync(path.join(dir, 'page.html'), String(args.html), { mode: 0o600 })
          await page.loadFile(path.join(dir, 'page.html'))
        } finally { fs.rmSync(dir, { recursive: true, force: true }) }
      }
      if (method === 'app:print') {
        // The smoke test cannot answer a print dialog: it keeps the page.
        if (SMOKE) { fs.writeFileSync(path.join(dataDir, 'printed.html'), String(args.html)); return { ok: true } }
        const opts = size ? { pageSize: { width: Math.round(size.width * 25400), height: Math.round(size.height * 25400) }, margins: { marginType: 'none' } } : { pageSize: paper }
        await new Promise((resolve) => page.webContents.print({ printBackground: true, ...opts }, () => resolve()))
        return { ok: true }
      }
      const pdf = await page.webContents.printToPDF(size
        ? { printBackground: true, pageSize: size, margins: { top: 0, bottom: 0, left: 0, right: 0 } }
        : { printBackground: true, pageSize: paper })
      const name = String((args && args.name) || 'PearOffice.pdf').replace(/[\\/:*?"<>|]/g, ' ')
      // The smoke test saves without asking.
      const file = SMOKE
        ? path.join(dataDir, name)
        : (await dialog.showSaveDialog(sender, { defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'PDF', extensions: ['pdf'] }] })).filePath
      if (!file) return { ok: false }
      fs.writeFileSync(file, pdf)
      return { ok: true, file }
    } finally {
      page.destroy()
    }
  }
  // About: web and email links open outside the app.
  if (method === 'app:openUrl') {
    const url = String((args && args.url) || '')
    // The smoke test notes what would open instead of starting a browser.
    if (SMOKE) {
      fs.appendFileSync(path.join(dataDir, 'opened.txt'), url + '\n')
      // A smoke run can ask for the "PearCal isn't installed" answer.
      if (urlKind(url) === 'pearcal' && process.env.PEAROFFICE_SMOKE_NO_PEARCAL === '1') return { ok: false, notInstalled: true }
      return { ok: true }
    }
    // macOS and Windows say which app handles a scheme; Linux's xdg-open
    // fails instead when nothing does.
    const hasApp = (u) => process.platform === 'linux' || !!app.getApplicationNameForProtocol(u)
    return openUrl(url, { open: (u) => shell.openExternal(u), hasApp })
  }
  // After a device link or a phrase restore the identity changed: start a
  // fresh worklet and reload the UI.
  if (method === 'app:update') return updates ? updates.state() : { update: null, apply: { status: 'idle' } }
  if (method === 'app:updateApply') {
    if (!updates) throw new Error('Updates are off in this copy')
    return updates.apply()
  }
  // The smoke parts other than onboarding start with the tour already done.
  if (method === 'app:onboarding' && SMOKE && process.env.PEAROFFICE_NO_ONBOARDING === '1') return { done: true }
  // Nor do they start with the What's new pop-up.
  if (method === 'app:whatsNewSeen' && SMOKE && process.env.PEAROFFICE_SMOKE_PART !== 'whats-new') return { seen: '999.0.0' }
  // Data folder (desktop/data-folder.js): where it is, picking a new one, moving.
  if (method === 'app:dataFolder') {
    if (!DATA_FOLDER_ON) return { available: false }
    const here = app.getPath('userData')
    return { available: true, path: here, isDefault: dataFolder.same(here, DEFAULT_ROOT), defaultPath: DEFAULT_ROOT, size: dataFolder.sizeOf(here, [POINTER]), moved: !!DATA_ROOT.moved, moveError: DATA_ROOT.moveError || null }
  }
  if (method === 'app:dataFolderPick') {
    if (!DATA_FOLDER_ON) return { error: 'Not available here.' }
    const here = app.getPath('userData')
    const r = await dialog.showOpenDialog(sender, { title: 'Choose a folder for PearOffice\'s data', properties: ['openDirectory', 'createDirectory', 'promptToCreate'] })
    if (r.canceled || !r.filePaths[0]) return { canceled: true }
    const to = r.filePaths[0]
    const rel = path.relative(here, to)
    if (dataFolder.same(to, here) || (rel && !rel.startsWith('..') && !path.isAbsolute(rel))) return { error: 'Choose a folder outside the one PearOffice uses now.' }
    if (!dataFolder.usable(to)) return { error: 'Choose an empty folder. ' + to + ' already has files in it.' }
    const size = dataFolder.sizeOf(here, [POINTER])
    try {
      let probe = to
      while (!fs.existsSync(probe)) probe = path.dirname(probe)
      const st = fs.statfsSync(probe)
      if (st.bavail * st.bsize < size * 1.1) return { error: 'That drive does not have room. PearOffice needs ' + Math.ceil(size * 1.1 / 1048576) + ' MB.' }
    } catch {}
    return { path: to, size }
  }
  if (method === 'app:dataFolderMove') {
    if (!DATA_FOLDER_ON) return { error: 'Not available here.' }
    const here = app.getPath('userData')
    const to = args && args.toDefault ? DEFAULT_ROOT : String((args && args.path) || '')
    if (!to || dataFolder.same(to, here)) return { error: 'Nothing to move.' }
    if (!dataFolder.usable(to)) return { error: 'Choose an empty folder.' }
    dataFolder.writePointer(POINTER, { path: to, moveFrom: here })
    log('data folder: moving to', to, 'on restart')
    // Close the stores properly, then start again to move.
    setTimeout(() => { app.relaunch(); app.quit() }, 300)
    return { ok: true }
  }
  if (method === 'app:takeFile') return { file: takeFile() }
  if (method === 'app:settings') return { ...settings, startAtLogin: settings.startAtLogin && loginItem.isEnabled(), portable: !!PORTABLE }
  if (method === 'app:setSetting') {
    const patch = {}
    for (const k of Object.keys(DEFAULTS)) if (args && typeof args[k] === 'boolean') patch[k] = args[k]
    writeSettings(patch)
    return settings
  }
  if (method === 'app:seederHost') {
    if (!seeder || !seeder.running) return { running: false }
    return { running: true, ...(await seeder.call('status')) }
  }
  if (method === 'app:seederHostPair') {
    if (!seeder || !seeder.running) throw new Error('The seeder on this computer is not running')
    return seeder.call('pair')
  }
  if (method === 'app:seederHostDevices') {
    if (!seeder || !seeder.running) throw new Error('The seeder on this computer is not running')
    return seeder.call('devices')
  }
  if (method === 'app:seederHostForget') {
    if (!seeder || !seeder.running) throw new Error('The seeder on this computer is not running')
    return seeder.call('forget', { deviceKey: String((args && args.deviceKey) || '') })
  }
  // About > Open-source software: this app's licence and the bundled ones.
  if (method === 'app:licenses') {
    const read = (f) => fs.promises.readFile(f, 'utf8').then((s) => s.trim(), () => '')
    const [own, others] = await Promise.all([read(paths.licence), read(paths.notices)])
    return { text: [own, others].filter(Boolean).join('\n\n') || null }
  }
  if (method === 'app:restart') {
    await worklet.stop()
    await startWorklet()
    fileWindows.closeAll() // another identity: other files
    if (win && !win.isDestroyed()) win.webContents.reload()
    return { ok: true }
  }
  if (method === 'app:engineState') return { state: worklet.state, error: worklet.error, stuck: worklet.stuck }
  if (method === 'app:stuckSeen') { worklet.stuckSeen(); return { ok: true } }
  if (method === 'app:restartEngine') { await worklet.restart(); return { ok: worklet.state === 'running' } }
  // The data folder was copied from another computer (src/ui/Copied.jsx).
  if (method === 'app:copied') { await worklet.ready(); return { copied: worklet.copied } }
  if (method === 'app:startOver') {
    if (!worklet.copied) return { ok: false }
    await worklet.startOver()
    if (seeder && seeder.copied) {
      await stopSeeder()
      const dir = path.join(dataDir, 'seeder')
      if (fs.existsSync(dir)) {
        let to = dir + '-copied'
        for (let n = 2; fs.existsSync(to); n++) to = dir + '-copied-' + n
        fs.renameSync(dir, to)
      }
      if (settings.runSeeder) startSeeder().catch((err) => log('seeder failed to start:', err.message))
    }
    fileWindows.closeAll() // the copy's files
    if (win && !win.isDestroyed()) win.webContents.reload()
    return { ok: true }
  }
  // The smoke test stops the engine, or turns the data into a copy.
  if (SMOKE && method === 'app:smokeStopEngine') { process.kill(worklet._worklet._proc.pid, 'SIGKILL'); return { ok: true } }
  if (SMOKE && method === 'app:smokeCopyData') {
    const store = path.join(dataDir, 'pearoffice', 'store')
    await worklet.stop()
    fs.cpSync(store, store + '.new', { recursive: true })
    fs.rmSync(store, { recursive: true })
    fs.renameSync(store + '.new', store)
    await startWorklet().catch(() => {})
    win.webContents.reload()
    return { ok: true }
  }
  // The smoke test has the next few edits of a document or deck refused.
  if (SMOKE && method === 'app:smokeRefuse') { smokeRefuse = args.times; return { ok: true } }
  if (smokeRefuse > 0 && /^(doc|slides):update$/.test(method)) { smokeRefuse--; throw new Error('Still getting edit access to this file. Try again in a moment.') }
  if (typeof method !== 'string' || !/^(sheet|file|doc|slides|media|font|app|seeder|link|donation):[A-Za-z]+$/.test(method)) throw new Error('bad method')
  return worklet.call(method, args || {}, { timeoutMs: CALL_TIMEOUTS[method] || 15000 })
})

let smokeRefuse = 0

// Calls that wait on another device or do heavy work get longer than the
// default 15 s: linking waits up to 2 minutes for the other device and then for
// the person there, until its link's 5 minutes are over, pairing with a
// seeder up to its 5 minute window (src/seeder/protocol.js).
const CALL_TIMEOUTS = {
  'link:join': 600000,
  'link:answer': 60000,
  'seeder:pair': 330000,
  'file:compact': 180000,
  'sheet:compact': 180000,
  'file:removeMember': 180000,
  'sheet:removeMember': 180000,
  'file:fromTemplate': 180000,
  'sheet:import': 120000,
  'doc:import': 120000,
  'slides:import': 120000
}

// A picture on the system clipboard, for pasting into a document or slide
// when the page itself gets none: a picture copied in a browser or photo
// viewer often reaches the page only as HTML with a link, and a picture file
// copied in a file manager only as its path. { data (base64), mime, name }
// or null. At most 20 MB.
const PICTURE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }
const CLIPBOARD_PICTURE_MAX = 20 * 1024 * 1024
async function clipboardPicture () {
  // This Electron's clipboard is the asynchronous one: items, each with
  // MIME types and their data as Blobs.
  let items = []
  try { items = await clipboard.read() } catch { return null }
  for (const item of items) {
    const type = item.types.find((t) => Object.values(PICTURE_TYPES).includes(t))
    if (!type) continue
    try {
      const buf = Buffer.from(await (await item.getType(type)).arrayBuffer())
      if (buf.length && buf.length <= CLIPBOARD_PICTURE_MAX) return { data: buf.toString('base64'), mime: type, name: 'Pasted picture.' + (type.split('/')[1] === 'jpeg' ? 'jpg' : type.split('/')[1]) }
    } catch {}
  }
  for (const item of items) {
    if (!item.types.includes('text/uri-list')) continue
    let uris = ''
    try { uris = await (await item.getType('text/uri-list')).text() } catch { continue }
    for (const line of uris.split(/\r?\n/)) {
      if (!line.startsWith('file://')) continue
      let file
      try { file = require('node:url').fileURLToPath(line.trim()) } catch { continue }
      const mime = PICTURE_TYPES[(path.extname(file).slice(1) || '').toLowerCase()]
      if (!mime) continue
      try {
        const st = await fs.promises.stat(file)
        if (!st.isFile() || st.size > CLIPBOARD_PICTURE_MAX) continue
        return { data: (await fs.promises.readFile(file)).toString('base64'), mime, name: path.basename(file) }
      } catch {}
    }
  }
  return null
}

// The right-click menu for text: spelling suggestions, cut, copy, paste and
// select all. Pages that show their own menu (the sheet grid, slides) stop
// the browser's, so this never appears over theirs.
function editMenu (contents, params) {
  const items = []
  for (const word of (params.dictionarySuggestions || []).slice(0, 5)) items.push({ label: word, click: () => contents.replaceMisspelling(word) })
  if (params.misspelledWord) items.push({ label: 'Add to dictionary', click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord) })
  if (items.length) items.push({ type: 'separator' })
  const f = params.editFlags || {}
  if (params.isEditable) {
    items.push({ label: 'Cut', role: 'cut', enabled: !!f.canCut })
    items.push({ label: 'Copy', role: 'copy', enabled: !!f.canCopy })
    items.push({ label: 'Paste', role: 'paste', enabled: !!f.canPaste })
    items.push({ type: 'separator' })
    items.push({ label: 'Select all', role: 'selectAll' })
  } else if (params.selectionText && params.selectionText.trim()) {
    items.push({ label: 'Copy', role: 'copy' })
  }
  while (items.length && items[items.length - 1].type === 'separator') items.pop()
  if (!items.length) return null
  return Menu.buildFromTemplate(items)
}

// What every window of the UI gets: no menu bar, links in the system
// browser, no navigation, the text menu.
function guard (w) {
  w.removeMenu()
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  // A show ends with the window it was started from.
  w.on('closed', () => { if (presenting && presenter === w) presentEnd() })
  w.webContents.on('context-menu', (e, params) => {
    const menu = editMenu(w.webContents, params)
    if (menu) menu.popup({ window: w })
  })
}

// As Electron's own, without the developer tools.
const MAC_MENU = [
  { role: 'appMenu' },
  { role: 'fileMenu' },
  { role: 'editMenu' },
  { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
  { role: 'windowMenu' }
]

function createWindow () {
  const place = createMainPlace({ screen, dataDir, log })
  win = new BrowserWindow({
    ...place.bounds(),
    minWidth: 640,
    minHeight: 400,
    title: 'PearOffice',
    icon: process.platform === 'linux' ? ICON : undefined,
    // Started at login with the tray on: stay hidden until opened.
    show: !SMOKE && !(stayRunning() && loginItem.launchedAtLogin()),
    backgroundColor: '#f7f7f4',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      offscreen: SMOKE
    }
  })
  guard(win)
  place.follow(win, () => presenting)
  win.on('close', (e) => {
    if (presenting && presenter === win) presentEnd()
    if (!quitting && stayRunning()) {
      e.preventDefault()
      win.hide()
    }
  })
  // Closing the main window closes PearOffice, file windows too (they open
  // again next time).
  win.on('closed', () => { if (!quitting) app.quit() })
  // The file windows open again once the main window shows.
  const reopenWindows = async () => { await worklet.ready(); if (worklet.stuck) fileWindows.gone(worklet.stuck); if (!worklet.copied) fileWindows.restore() }
  if (win.isVisible() || SMOKE) win.webContents.once('did-finish-load', reopenWindows)
  else win.once('show', reopenWindows)
  win.loadFile(paths.ui)
  return win
}

app.whenReady().then(async () => {
  if (process.platform !== 'darwin') spelling.neverFetch()
  // Electron's own menu has the developer tools. Windows have no menu bar
  // (guard), so the keys in a menu work on a Mac only.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate(MAC_MENU) : null)
  if (MOVING) return // desktop/moving.js
  // The chosen data folder is not there (a drive unplugged): never start
  // fresh, which would make a new identity. Ask instead.
  if (DATA_ROOT.missing) {
    const pick = dialog.showMessageBoxSync({
      type: 'warning',
      title: 'PearOffice',
      message: 'PearOffice cannot find its data folder',
      detail: DATA_ROOT.missing + '\n\nIf it is on a drive that is not plugged in, plug it in and try again.',
      buttons: ['Try again', 'Use the default folder', 'Quit'],
      defaultId: 0,
      cancelId: 2
    })
    if (pick === 1) {
      const sure = dialog.showMessageBoxSync({
        type: 'warning',
        title: 'PearOffice',
        message: 'Use the default folder instead?',
        detail: 'PearOffice will start with what is in ' + DEFAULT_ROOT + ', which is not the same as your files in ' + DATA_ROOT.missing + '. Nothing in that folder is changed.',
        buttons: ['Use the default folder', 'Cancel'],
        defaultId: 1,
        cancelId: 1
      })
      if (sure === 0) dataFolder.clearPointer(POINTER)
    }
    if (pick !== 2) app.relaunch()
    app.exit(0)
    return
  }
  // An invite link in argv is a secret: log only that there is one.
  log('data', dataDir, 'argv', process.argv.slice(1).map((a) => String(a).startsWith('pearoffice://') ? 'pearoffice://...' : a).join(' '), 'stayRunning', stayRunning())
  // The UI needs no camera, microphone, location, notifications or the like.
  // Only writing to the clipboard (the Copy buttons) is allowed.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'clipboard-sanitized-write'))
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'clipboard-sanitized-write')
  const ready = startWorklet().catch((err) => {
    log('worklet failed to start:', err.message)
    if (SMOKE) throw err
  })
  syncLoginItem()
  if (process.platform !== 'darwin') try { spelling.useOwnLists(paths.spelling) } catch (err) { log('spelling lists:', err.message) }
  createWindow()
  if (stayRunning()) createTray()
  if (!SMOKE) log(win.isVisible() ? 'window shown' : 'started hidden in the tray')
  if (settings.runSeeder) startSeeder().catch((err) => log('seeder failed to start:', err.message))
  // Tell the windows too: the update bar otherwise asks only every 10 minutes.
  updates = startUpdates({ app, log, portable: !!PORTABLE, onChange: () => { setTrayMenu(); sendAll({ name: 'app:updateChanged', data: {} }) } })
  if (SMOKE) {
    // Downloads (Export) go straight to the smoke test's data folder.
    win.webContents.session.on('will-download', (_e, item) => {
      const target = path.join(dataDir, 'downloads', item.getFilename())
      require('node:fs').mkdirSync(path.dirname(target), { recursive: true })
      item.setSavePath(target)
    })
    require('./smoke-run').run({ app, win, ready, log, dataDir, getTray: () => tray })
  }
})

app.on('second-instance', (_e, argv) => {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus() }
  sendLink(linkIn(argv))
  // The second copy's own arguments: its exe first, then what it was given.
  sendFile(fileIn(argv.slice(ARGS_FROM)))
})

// macOS hands files over with an event, before or after ready.
app.on('open-file', (e, file) => { e.preventDefault(); sendFile(file) })

app.on('open-url', (e, url) => { e.preventDefault(); sendLink(url) }) // macOS

app.on('window-all-closed', () => { if (!MOVING) app.quit() })

app.on('activate', showWindow) // macOS: clicking the dock icon

app.on('before-quit', async (e) => {
  if (quitting) return
  quitting = true
  if (!worklet) return
  e.preventDefault()
  await Promise.all([worklet.stop(), stopSeeder()])
  app.quit()
})
