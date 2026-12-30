// The main window's size and place, kept in main-window.json in the data
// folder. (File windows keep theirs in windows.json, file-windows.js.)

const fs = require('node:fs')
const path = require('node:path')
const { onScreen } = require('./file-windows')

const SIZE = { width: 1280, height: 820 }
const SAVE_MS = 500

function createMainPlace ({ screen, dataDir, log = () => {} }) {
  const file = path.join(dataDir, 'main-window.json')
  let saved = {}
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {} } catch {}

  // For a new window: where the last one was. When that screen is gone, its
  // size in the middle of the one there is.
  function bounds () {
    if (onScreen(screen, saved.bounds)) return saved.bounds
    if (!saved.bounds) return SIZE
    const area = screen.getPrimaryDisplay().workArea
    const size = (k) => Math.min(Number(saved.bounds[k]) || SIZE[k], area[k])
    return { width: size('width'), height: size('height') }
  }

  // `skip` is true while a slide show has the window full screen.
  function follow (w, skip) {
    const { maximized, fullScreen } = saved
    let timer = null
    const write = () => {
      clearTimeout(timer)
      timer = null
      if (w.isDestroyed() || skip()) return
      saved = { bounds: w.getNormalBounds(), maximized: w.isMaximized(), fullScreen: w.isFullScreen() }
      try { fs.writeFileSync(file, JSON.stringify(saved)) } catch (err) { log('main-window.json not written:', err.message) }
    }
    const start = () => {
      if (maximized) w.maximize()
      if (fullScreen) w.setFullScreen(true)
      for (const ev of ['move', 'resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) w.on(ev, () => { if (!timer) timer = setTimeout(write, SAVE_MS) })
      w.on('close', write)
    }
    // Maximizing shows a window, so one that starts in the tray waits.
    if (w.isVisible()) start()
    else w.once('show', start)
  }

  return { bounds, follow }
}

module.exports = { createMainPlace }
