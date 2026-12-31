// Smoke test part "app": the shell around the editors. The New picker,
// theme, Seeder and Devices panels, the local seeder, keep online and start
// at login, profile picture, About, sharing, backups, removing a file and
// the file list.

const fs = require('node:fs')
const path = require('node:path')

module.exports = async function app (t) {
  const { js, wc, step, waitFor, openSettings, win, getTray, dataDir, result, sleep } = t

  // The About button sits level with the Settings gear.
  result.aboutLevel = await js("(() => { const c = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 }; return Math.round((c(document.querySelector('.me-bar .about-button svg')) - c(document.querySelector('.me-row .gear'))) * 10) / 10 })()")
  // The empty screen's start buttons (PEAROFFICE_SMOKE_EMPTY_SHOT=<file>).
  await t.shot('PEAROFFICE_SMOKE_EMPTY_SHOT')
  result.startButtonSizes = await js("[...document.querySelectorAll('.empty-actions > *')].map((b) => { const r = b.getBoundingClientRect(); return b.tagName + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) }).join(', ')")
  result.startButtonsEqual = await js("(() => { const w = [...document.querySelectorAll('.empty-actions > *')].map((b) => Math.round(b.getBoundingClientRect().width)); const h = [...document.querySelectorAll('.empty-actions > *')].map((b) => Math.round(b.getBoundingClientRect().height)); return w.length === 3 && Math.max(...w) - Math.min(...w) <= 1 && Math.max(...h) - Math.min(...h) <= 1 })()")
  // New asks the kind: spreadsheet, document or slides.
  await js("document.querySelector('.sidebar .new-sheet').click()")
  await waitFor('kind choices', "document.querySelectorAll('.kind-choice').length === 3")
  await t.shot('PEAROFFICE_SMOKE_NEW_SHOT')
  result.kinds = await js("[...document.querySelectorAll('.kind-choice')].map((b) => b.querySelector('.kind-label').textContent + (b.disabled ? ' (soon)' : '')).join(', ')")
  await js("document.querySelector('.panel .close').click()")
  await waitFor('new picker closed', "!document.querySelector('.kind-choice')")
  // Two sheets: removing one later leaves the other in the file list.
  await t.newSheet()
  await t.newSheet()
  step('two sheets created')

  // The file's More menu closes on Esc and on a press outside it.
  const moreOpen = "!!document.querySelector('.more-menu')"
  await js("document.querySelector('.toolbar .more-button').click()")
  await waitFor('more menu', moreOpen)
  t.wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); t.wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await waitFor('closed by Esc', '!' + moreOpen)
  await js("document.querySelector('.toolbar .more-button').click()")
  await waitFor('more menu', moreOpen)
  const [ox, oy] = await js("(() => { const r = document.querySelector('.toolbar .title').getBoundingClientRect(); return [Math.round(r.left + 10), Math.round(r.top + r.height / 2)] })()")
  t.wc.sendInputEvent({ type: 'mouseDown', x: ox, y: oy, button: 'left', clickCount: 1 })
  t.wc.sendInputEvent({ type: 'mouseUp', x: ox, y: oy, button: 'left', clickCount: 1 })
  await waitFor('closed by a press outside', '!' + moreOpen)
  await js("document.activeElement && document.activeElement.blur()")
  step('more menu closes')

  // In a short window the menu stays inside it (scrolling when it must; the
  // window cannot get short enough here to need it); a submenu opens beside
  // its item, inside the window too (src/ui/Menu.jsx).
  const [w0, h0] = t.win.getContentSize()
  t.win.setContentSize(w0, 300)
  await sleep(300)
  await js("document.querySelector('.toolbar .more-button').click()")
  await waitFor('more menu in a short window', moreOpen)
  const fits = (sel) => `(() => { const m = document.querySelector('${sel}'); if (!m) return false; const r = m.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth })()`
  await waitFor('menu inside the window', fits('.more-menu:not(.submenu)'))
  await js("document.querySelector('.more-menu li.save-sub').click()")
  // Beside its item: to the right, or to the left when there is no room.
  await waitFor('submenu inside the window, beside its item', fits('.more-menu.submenu') + " && (() => { const sub = document.querySelector('.more-menu.submenu').getBoundingClientRect(); const it = document.querySelector('.more-menu li.save-sub').getBoundingClientRect(); return sub.left >= it.right - 4 || sub.right <= it.left + 4 })()")
  await t.shot('PEAROFFICE_SMOKE_MENU_SHOT', 200) // the menu and Save as, in a short window
  t.wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); t.wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await waitFor('closed', '!' + moreOpen)
  t.win.setContentSize(w0, h0)
  await sleep(300)
  step('menus fit the window')

  // With a file worth recovering, a dot on Settings (and on Devices inside
  // it) asks for the phrase to be written down, until it is shown below.
  // PEAROFFICE_SMOKE_NUDGE_SHOT=<file> saves the side menu and Settings.
  await waitFor('reminder dot', "!!document.querySelector('.me-row .nudge-dot')")
  await js("document.documentElement.dataset.theme = 'light'")
  await t.shot('PEAROFFICE_SMOKE_NUDGE_SHOT', 300)
  await openSettings()
  await waitFor('reminder in settings', "!!document.querySelector('.panel .settings-devices .nudge-dot')")
  if (process.env.PEAROFFICE_SMOKE_NUDGE_SHOT) {
    process.env.PEAROFFICE_SMOKE_NUDGE_SETTINGS_SHOT = process.env.PEAROFFICE_SMOKE_NUDGE_SHOT.replace(/(\.png)?$/, '-settings.png')
    await t.shot('PEAROFFICE_SMOKE_NUDGE_SETTINGS_SHOT', 300)
  }
  await js("delete document.documentElement.dataset.theme")
  await js("document.querySelector('.panel .close').click()")
  result.nudgeShown = true
  step('phrase reminder dot')

  // The theme and toolbar position settings.
  await openSettings()
  await js("[...document.querySelectorAll('.theme-choice button')].find((b) => b.textContent.trim() === 'Dark').click()")
  await waitFor('dark theme', "document.documentElement.dataset.theme === 'dark' && getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() === '#171a17'")
  await js("[...document.querySelectorAll('.theme-choice button')].find((b) => b.textContent.trim() === 'System').click()")
  await waitFor('system theme', '!document.documentElement.dataset.theme')
  await js("[...document.querySelectorAll('.toolbar-choice button')].find((b) => b.textContent.trim() === 'Bottom').click()")
  await waitFor('bottom toolbar', "document.documentElement.dataset.toolbar === 'bottom'")
  await js("document.querySelector('.panel .close').click()")
  await waitFor('sheet bottom toolbar', "!!document.querySelector('.sheet-bottom-tools')")
  await js("document.querySelector('.sheet-bottom-tools [aria-label=\"Text colour\"]').click()")
  await waitFor('palette open upward', "!!document.querySelector('.sheet-bottom-tools .palette')")
  await js("document.querySelector('.sheet-bottom-tools [aria-label=\"Text colour\"]').click()")
  await openSettings()
  await js("[...document.querySelectorAll('.toolbar-choice button')].find((b) => b.textContent.trim() === 'Top').click()")
  await waitFor('top toolbar', '!document.documentElement.dataset.toolbar')
  await js("document.querySelector('.panel .close').click()")
  result.theme = true
  result.toolbarPosition = true
  step('theme and toolbar position')

  // Connect anywhere (the relay fallback): on by default, off kept after
  // reopening Settings, then on again.
  await openSettings()
  await waitFor('relay switch on', "!!document.querySelector('.panel .connect-anywhere input:checked')")
  await js("document.querySelector('.panel .connect-anywhere input').click()")
  await waitFor('relay off saved', "(async () => (await window.pearoffice.call('app:relay')).useRelay === false)()")
  await js("document.querySelector('.panel .close').click()")
  await openSettings()
  await waitFor('relay switch still off', "!!document.querySelector('.panel .connect-anywhere input:not(:checked)')")
  await js("document.querySelector('.panel .connect-anywhere input').click()")
  await waitFor('relay on again', "(async () => (await window.pearoffice.call('app:relay')).useRelay === true)()")
  await js("document.querySelector('.panel .close').click()")
  result.relaySwitch = true
  await relayDetails(t)
  step('connect anywhere')

  // Check spelling: on by default; off reaches every editor (they inherit
  // the page's attribute) and stays off after reopening Settings.
  const probe = "(() => { const d = document.createElement('div'); d.contentEditable = 'true'; document.body.appendChild(d); const on = d.spellcheck; d.remove(); return on })()"
  const spellOnAtStart = await js(probe)
  await openSettings()
  await waitFor('spelling on', "!!document.querySelector('.panel .spelling input:checked')")
  await js("document.querySelector('.panel .spelling input').click()")
  await waitFor('spelling off on the page', "document.documentElement.getAttribute('spellcheck') === 'false'")
  const spellOff = await js(probe)
  await js("document.querySelector('.panel .close').click()")
  await openSettings()
  await waitFor('spelling switch still off', "!!document.querySelector('.panel .spelling input:not(:checked)')")
  await js("document.querySelector('.panel .spelling input').click()")
  await waitFor('spelling on again', "document.documentElement.getAttribute('spellcheck') === 'true'")
  await js("document.querySelector('.panel .close').click()")
  result.spelling = spellOnAtStart === true && spellOff === false
  step('check spelling', JSON.stringify({ spellOnAtStart, spellOff }))

  // The Seeder and Devices panels reach the engine (seeder: and link: calls).
  await openSettings()
  await js("document.querySelector('.panel .settings-seeder').click()")
  await waitFor('seeder panel', "!!document.querySelector('.panel.seeder-panel input[aria-label=\"Seeder pairing link\"]')")
  await waitFor('seeder list from the engine', "(async () => Array.isArray(await window.pearoffice.call('seeder:list')))()")
  await js("document.querySelector('.panel .close').click()")
  await openSettings()
  await js("document.querySelector('.panel .settings-devices').click()")
  await waitFor('devices panel', "[...document.querySelectorAll('.panel button')].some((b) => b.textContent.trim() === 'Link a new device')")
  // Back returns to Settings.
  await js("document.querySelector('.panel .back').click()")
  await waitFor('back in settings', "!!document.querySelector('.panel.settings')")
  await js("document.querySelector('.panel .settings-devices').click()")
  await waitFor('devices panel again', "[...document.querySelectorAll('.panel button')].some((b) => b.textContent.trim() === 'Link a new device')")
  await js("[...document.querySelectorAll('.panel button')].find((b) => b.textContent.trim() === 'Link a new device').click()")
  await waitFor('device link', "(document.querySelector('.panel input') || {}).value?.startsWith('pearoffice://link?')")
  await js("document.querySelector('.panel .close').click()")
  await openSettings()
  await js("document.querySelector('.panel .settings-devices').click()")
  await js("[...document.querySelectorAll('.panel button')].find((b) => b.textContent.trim() === 'Show phrase').click()")
  await waitFor('recovery phrase', "document.querySelectorAll('.phrase li').length === 12")
  await js("document.querySelector('.panel .close').click()")
  await waitFor('reminder dot gone', "!document.querySelector('.me-row .nudge-dot')")
  result.nudgeGone = true
  // Linking on a device that has files: it says what would be removed and
  // which files only it has, and Back goes back (nothing is removed).
  await openSettings()
  await js("document.querySelector('.panel .settings-devices').click()")
  await js("[...document.querySelectorAll('.panel button')].find((b) => b.textContent.trim() === 'This is the new device').click()")
  await waitFor('link field', "!!document.querySelector('.panel input[aria-label=\"Device link\"]')")
  await js("(() => { const i = document.querySelector('.panel input[aria-label=\"Device link\"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'pearoffice://link?rv=' + 'A'.repeat(43) + '&k=' + 'B'.repeat(43) + '&a=' + 'c'.repeat(64) + '&v=2'); i.dispatchEvent(new Event('input', { bubbles: true })) })()")
  await js("document.querySelector('.panel form button[type=submit]').click()")
  await waitFor('asks before linking', "(document.querySelector('.popup h2') || {}).textContent === 'Link this computer to another device?'")
  await js("document.querySelector('.popup button.primary').click()")
  await waitFor('replace screen', "!!document.querySelector('.replace-files')")
  await t.shot('PEAROFFICE_SMOKE_REPLACE_SHOT')
  result.replaceScreen = await js("(() => { const r = document.querySelector('.replace-files'); return r.textContent.includes('already has files') && r.querySelectorAll('.warn li').length === 2 && !!r.querySelector('button.danger') })()")
  await js("[...document.querySelectorAll('.replace-files button')].find((b) => b.textContent.trim() === 'Back').click()")
  await waitFor('back at the link field', "!!document.querySelector('.panel input[aria-label=\"Device link\"]')")
  await js("document.querySelector('.panel .close').click()")
  // Linked devices (proposals/2026-10-07-device-names.md): this device, named
  // from its platform, renamed in place; Esc cancels, Enter saves.
  await openSettings()
  await js("document.querySelector('.panel .settings-devices').click()")
  const defaultName = { linux: 'Linux computer', win32: 'Windows computer', darwin: 'Mac' }[process.platform] || 'Computer'
  const rowText = "[...document.querySelectorAll('.linked-devices .device-row')].map((r) => r.querySelector('.device-name')?.textContent + '|' + (r.querySelector('.device-status')?.textContent || '')).join(',')"
  await waitFor('this device listed', rowText + " === '" + defaultName + "|This device' && document.querySelector('.linked-devices').textContent.includes('Link another device to see it here.') && !!document.querySelector('.linked-devices .devices-note') && !document.querySelector('.linked-devices .danger-icon')")
  await js("document.querySelector('.device-row .icon-button').click()")
  await waitFor('rename field', "document.activeElement === document.querySelector('.device-row input')")
  await t.type('Nope', 10)
  await t.key('Escape')
  await waitFor('Esc cancels', rowText + " === '" + defaultName + "|This device'")
  await js("document.querySelector('.device-row .icon-button').click()")
  await waitFor('rename field again', "document.activeElement === document.querySelector('.device-row input') && document.querySelector('.device-row input').placeholder === 'e.g. Work laptop'")
  await t.type('Work laptop', 10)
  await t.shot('PEAROFFICE_SMOKE_DEVICE_RENAME_SHOT')
  await t.key('Enter')
  await waitFor('renamed', rowText + " === 'Work laptop|This device'")
  await js("document.querySelector('.panel .close').click()")
  await openSettings()
  await js("document.querySelector('.panel .settings-devices').click()")
  await waitFor('name kept after reopening', rowText + " === 'Work laptop|This device'")
  await js("document.querySelector('.panel .close').click()")
  // And after the window reloads (the name comes from the worklet).
  win.webContents.reload()
  await waitFor('reloaded', "!!document.querySelector('.me-row .gear')", 20000)
  await openSettings()
  await js("document.querySelector('.panel .settings-devices').click()")
  await waitFor('name kept after a reload', rowText + " === 'Work laptop|This device'")
  result.linkedDevices = await js(rowText)
  await devicesShot(t)
  // Post-removal notice banner when this device was removed by another.
  await js("window.pearoffice.call('app:setUnlinkedNotice', { show: true })")
  win.webContents.reload()
  await waitFor('unlinked notice shown', "!!document.querySelector('.unlinked-notice')", 20000)
  await t.shot('PEAROFFICE_SMOKE_UNLINKED_SHOT', 200)
  await js("document.querySelector('.unlinked-notice button').click()")
  await waitFor('unlinked notice dismissed', "!document.querySelector('.unlinked-notice')")
  result.unlinkedNotice = true
  // The reload closed the open sheet: open one again for the steps below.
  await waitFor('file list back', "!!document.querySelector('.sheet-link:not(.all-files)')")
  await js("document.querySelector('.sheet-link:not(.all-files)').click()")
  await waitFor('sheet open again', "!!document.querySelector('.grid .body') && !!document.querySelector('.toolbar .share')")
  step('seeder and devices panels')

  // Run a seeder on this computer, pair this device with it, show its QR.
  await openSettings()
  await js("document.querySelector('.panel .settings-seeder').click()")
  await waitFor('local seeder switch', "[...document.querySelectorAll('.panel label')].some((l) => l.textContent.includes('Run this computer as a seeder'))")
  // How long each stage takes, in ms (first connections were slow on Windows).
  const seederMs = {}
  let t0 = Date.now()
  await js("[...document.querySelectorAll('.panel label')].find((l) => l.textContent.includes('Run this computer as a seeder')).querySelector('input').click()")
  await waitFor('local seeder running', "document.querySelector('.panel').textContent.includes('Holding')", 60000)
  seederMs.start = Date.now() - t0
  t0 = Date.now()
  await js("[...document.querySelectorAll('.panel button')].find((b) => b.textContent.trim() === 'Pair this device with it').click()")
  await waitFor('paired with the local seeder', "document.querySelector('.panel').textContent.includes('Paired. Your files are backing up to it.')", 60000)
  seederMs.pair = Date.now() - t0
  // It has a name, which can be changed, and lists this device by its name.
  const row = "document.querySelector('.seeder-panel .seeder-row')"
  await waitFor('its name', `/^Seeder on this computer.*file.*, paired on /.test(${row}.textContent)`)
  await js(`${row}.querySelector('[aria-label^="Rename"]').click()`)
  await waitFor('name field', `document.activeElement === ${row}.querySelector('input')`)
  await wc.insertText('Living room')
  await js(`${row}.querySelector('[aria-label="Save name"]').click()`)
  await waitFor('renamed', `/^Living room/.test(${row}.textContent)`)
  await js("document.querySelector('.panel .close').click()")
  await openSettings()
  await js("document.querySelector('.panel .settings-seeder').click()")
  const own = (await js("window.pearoffice.call('app:devices')")).find((d) => d.thisDevice).name
  await waitFor('this device on its seeder', `(document.querySelector('.host-devices .device-name') || {}).textContent === ${JSON.stringify(own)}`)
  await waitFor('the name is kept', `!!${row} && /^Living room/.test(${row}.textContent)`)
  await js(`${row}.querySelector('.danger').click()`)
  await waitFor('asks with the name', "(document.querySelector('.popup h2') || {}).textContent === 'Stop using \"Living room\"?'")
  await js("document.querySelector('.popup-buttons button').click()")
  result.seederName = true
  await t.shot('PEAROFFICE_SMOKE_SEEDER_SHOT', 300)
  t0 = Date.now()
  await js("[...document.querySelectorAll('.panel button')].find((b) => b.textContent.trim() === 'Show pairing code').click()")
  await waitFor('pairing QR', "!!document.querySelector('.pairing .qr svg')")
  await waitFor('seeder holds the sheets', "/Holding [1-9]/.test(document.querySelector('.panel').textContent)", 30000)
  seederMs.hold = Date.now() - t0
  await js("document.querySelector('.panel .close').click()")
  step('local seeder: running, paired, QR, holding sheets')
  result.timings = { 'seeder start': seederMs.start, 'seeder pair': seederMs.pair, 'seeder hold': seederMs.hold }

  // Keep sheets online: closing the window hides it, the app keeps running.
  await openSettings()
  await js("document.querySelector('.panel .keep-online input').click()")
  await waitFor('setting on', "document.querySelector('.keep-online input').checked")
  await waitFor('start at login shown', "!!document.querySelector('.start-at-login input')")
  await js("document.querySelector('.start-at-login input').click()")
  await waitFor('start at login on', "document.querySelector('.start-at-login input').checked")
  await js("document.querySelector('.panel .close').click()")
  if (process.platform === 'linux') {
    const entry = fs.readFileSync(path.join(dataDir, 'autostart', 'pearoffice.desktop'), 'utf8')
    result.autostart = /^Exec=.* "--hidden"$/m.test(entry)
  } else if (process.platform === 'darwin') {
    const agent = fs.readFileSync(path.join(dataDir, 'autostart', 'com.peerloom.pearoffice.login.plist'), 'utf8')
    result.autostart = agent.includes('<string>--hidden</string>')
  } else result.autostart = true
  // The checkbox ticks before the shell has the setting: wait for its tray,
  // or closing quits PearOffice.
  for (let i = 0; i < 50 && !getTray(); i++) await sleep(100)
  win.close()
  await sleep(500)
  result.keepOnline = !win.isDestroyed() && !!getTray()
  step('keep online: window hidden, tray up')

  // Profile picture: a picked image is shrunk, saved and shown, here and
  // in the share panel.
  await openSettings()
  await js(`(async () => {
    const c = document.createElement('canvas')
    c.width = 300; c.height = 200
    const g = c.getContext('2d')
    g.fillStyle = '#5b8c3a'; g.fillRect(0, 0, 300, 200)
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'))
    const dt = new DataTransfer()
    dt.items.add(new File([blob], 'me.png', { type: 'image/png' }))
    const input = document.querySelector('.panel .me input[type=file]')
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await waitFor('own picture shown', "!!document.querySelector('.panel .me-picture img.avatar') && !!document.querySelector('.me-row img.avatar')")
  result.avatar = await js("document.querySelector('.me-row img.avatar').src.startsWith('data:image/jpeg;base64,')")
  // About: version and the open-source list.
  await js("document.querySelector('.sidebar .about-button').click()")
  await waitFor('about', "document.querySelector('.panel').textContent.includes('Open-source software') && /Version \\d/.test(document.querySelector('.panel').textContent)")
  // Support development opens the Bitcoin sheet; back returns to About.
  await js("[...document.querySelectorAll('.about-toggle')].find((b) => b.textContent.trim() === 'Support development').click()")
  await waitFor('support', "!!document.querySelector('.donate-btc')")
  await t.shot('PEAROFFICE_SMOKE_ABOUT_SHOT', 300)
  await js("document.querySelector('.donate-btc').click()")
  await waitFor('bitcoin sheet', "document.querySelector('.panel h2').textContent === 'Bitcoin Lightning' && document.querySelector('.copy-field code').textContent === 'peerloomllc@strike.me' && document.querySelectorAll('.wallet').length === 4")
  await t.shot('PEAROFFICE_SMOKE_BTC_SHOT')
  await js("document.querySelector('.panel .back').click()")
  await waitFor('back to about', "document.querySelector('.panel h2').textContent === 'About PearOffice'")
  // Every licence text: this app's MIT licence and the bundled packages'.
  await js("[...document.querySelectorAll('.about-toggle')].find((b) => b.textContent.trim() === 'Open-source software').click()")
  await waitFor('licences button', "!!document.querySelector('.about-licences')")
  await js("document.querySelector('.about-licences').click()")
  // A checkout has the bundled list only after scripts/stage-desktop.js.
  await waitFor('licences', "!!document.querySelector('.licence-text') && document.querySelector('.licence-text').textContent.includes('PeerLoom LLC')", 10000)
  result.licenceList = await js("document.querySelector('.licence-text').textContent.includes('=== yjs@')")
  result.about = true
  // The donation reminder's check reaches the worklet (it once did not).
  result.donation = await js("window.pearoffice.call('donation:status').then((r) => r && r.due === false)")
  await js("document.querySelector('.panel .close').click()")
  await waitFor('owner picture in the sheet list', "!!document.querySelector('.sheet-link .sheet-owner img.avatar')")
  step('profile picture')

  // Share: the owner gets a single-use invite link.
  await js("document.querySelector('.toolbar .share').click()")
  await waitFor('share panel', "!!document.querySelector('.panel .invite-actions')")
  // It says that newcomers see earlier versions, and leads to Tidy up.
  await js("document.querySelector('.panel .tidy-first').click()")
  await waitFor('tidy up from share', "document.querySelector('.popup h2')?.textContent === 'Tidy up this sheet?'")
  await js("document.querySelector('.popup-buttons button').click(); document.querySelector('.toolbar .share').click()")
  await waitFor('share panel again', "document.querySelector('.panel .invite-actions')?.textContent.includes('They can also see earlier versions of this sheet.')")
  await js("[...document.querySelectorAll('.panel button')].find((b) => b.textContent.trim() === 'Invite to edit').click()")
  await waitFor('invite link', "(document.querySelector('.invite-link input') || {}).value?.startsWith('pearoffice://join?')")
  await waitFor('invite QR', "!!document.querySelector('.invite-link .qr svg')")
  result.inviteLink = (await js("document.querySelector('.invite-link input').value")).slice(0, 24)
  await t.shot('PEAROFFICE_SMOKE_SHARE_SHOT', 300)
  await waitFor('picture in the share panel', "!!document.querySelector('.people img.avatar')")
  step('invite link')

  // A link opened from outside meanwhile: Join is on top, and Share is still
  // there after it.
  wc.send('worklet:event', { name: 'app:deeplink', data: { url: await js("document.querySelector('.invite-link input').value") } })
  await waitFor('Join on top of Share', "(() => { const p = document.querySelector('.panel[aria-label=\"Join a file\"]'); if (!p) return false; const r = p.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + 12); return p.contains(at) })()")
  await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))")
  await waitFor('Share after Join', "!document.querySelector('.panel[aria-label=\"Join a file\"]') && !!document.querySelector('.panel .invite-actions')")
  step('a link over an open panel')

  // Stop backing up this sheet to the local seeder, then add it back.
  await waitFor('backups listed', "[...document.querySelectorAll('.backups li')].some((l) => l.textContent.startsWith('Living room added by you') && l.textContent.endsWith('Stop'))", 30000)
  await js("[...document.querySelectorAll('.backups button')].find((b) => b.textContent.trim() === 'Stop').click()")
  await waitFor('seeder stopped', "[...document.querySelectorAll('.backups button')].some((b) => b.textContent.trim() === 'Back up here')", 30000)
  await js("[...document.querySelectorAll('.backups button')].find((b) => b.textContent.trim() === 'Back up here').click()")
  await waitFor('seeder back', "[...document.querySelectorAll('.backups button')].some((b) => b.textContent.trim() === 'Stop')", 30000)
  result.backups = true
  step('stop and restart a backup')

  // Remove the open sheet from this device: it leaves the list.
  await js("document.querySelector('.panel .close').click()")
  result.sheetsBefore = await js("document.querySelectorAll('.sheet-link:not(.all-files)').length")
  await js("document.querySelector('.toolbar .more-button').click()")
  await waitFor('File submenu', "!!document.querySelector('.more-menu li.file-sub')")
  await js("document.querySelector('.more-menu li.file-sub').click()")
  await waitFor('more menu', "[...document.querySelectorAll('.more-menu li')].some((l) => l.textContent.trim() === 'Delete for everyone')")
  await js("[...document.querySelectorAll('.more-menu li')].find((l) => l.textContent.trim() === 'Remove from this device').click()")
  await waitFor('confirm', "[...document.querySelectorAll('.popup button')].some((b) => b.textContent.trim() === 'Remove' && !b.disabled)")
  // Every count the list shows from here on: once out, it must stay out
  // (an open editor asking for the list while the removal cleared its
  // storage once brought it back).
  await js("(() => { const n = () => document.querySelectorAll('.sheet-link:not(.all-files)').length; const seen = window.__smokeCounts = [n()]; window.__smokeCountsOff = new MutationObserver(() => { if (n() !== seen[seen.length - 1] && seen.length < 50) seen.push(n()) }); window.__smokeCountsOff.observe(document.body, { childList: true, subtree: true }) })()")
  await js("[...document.querySelectorAll('.popup button')].find((b) => b.textContent.trim() === 'Remove').click()")
  await waitFor('sheet removed', "!document.querySelector('.popup') && document.querySelectorAll('.sheet-link:not(.all-files)').length === " + (result.sheetsBefore - 1), 30000)
  await sleep(2000)
  result.sheetCounts = await js("(() => { window.__smokeCountsOff.disconnect(); return window.__smokeCounts.join(' ') })()")
  result.sheetsAfter = await js("document.querySelectorAll('.sheet-link:not(.all-files)').length")
  step('removed from this device')

  // With nothing open, the start screen lists every file with its kind
  // (the other sheet stays open in its tab, src/ui/tabs.jsx).
  await js("document.querySelector('.sheet-link.all-files').click()")
  await waitFor('file list', "!!document.querySelector('.files-home') && document.querySelectorAll('.file-card:not(.folder-card):not(.new-folder-card)').length === " + result.sheetsAfter)
  await t.shot('PEAROFFICE_SMOKE_HOME_SHOT', 300)
  result.fileIcons = await js("document.querySelectorAll('.file-card .kind-icon.kind-sheet').length")
  await js("document.querySelector('.file-card:not(.folder-card):not(.new-folder-card)').click()")
  await waitFor('opened from the list', "!!document.querySelector('.grid .body')")
  step('file list')

  return Math.abs(result.aboutLevel) <= 0.5 && result.startButtonsEqual && result.nudgeShown && result.nudgeGone && result.seederName && result.toolbarPosition && result.relaySwitch && result.spelling && result.replaceScreen && result.unlinkedNotice && result.about && result.donation && result.kinds === 'Spreadsheet, Document, Slides' && result.fileIcons === result.sheetsAfter && result.keepOnline && result.avatar && result.autostart && result.backups && result.sheetsAfter === result.sheetsBefore - 1 && result.sheetCounts === result.sheetsBefore + ' ' + result.sheetsAfter && result.inviteLink.startsWith('pearoffice://join?s=')
}

// After a direct try that failed, Settings says so in plain words and copies
// the details (a made-up answer from the engine).
async function relayDetails (t) {
  const { ipcMain, clipboard } = require('electron')
  const handlers = ipcMain._invokeHandlers
  const real = handlers && handlers.get('worklet:call')
  if (!real) return
  handlers.set('worklet:call', async (e, method, args) => {
    const out = await real(e, method, args)
    return method === 'app:relay' ? { ...out, relayDials: 3, lastDirectFailure: { code: 'HOLEPUNCH_ABORTED', at: new Date(2026, 11, 30, 14, 5).getTime() } } : out
  })
  try {
    await t.openSettings()
    await t.waitFor('relay in plain words', "(document.querySelector('.relay-summary') || {}).textContent === 'Used the relay 3 times since PearOffice started. The last direct try did not work.'")
    await t.js("document.querySelector('.relay-details').click()")
    await t.waitFor('details copied', "document.querySelector('.relay-details').textContent === 'Copied'")
    const text = String(await clipboard.readText())
    if (!/^PearOffice \S+, (Linux|macOS|Windows)\. Connect anywhere: on, relay used 3 times\. Last direct try: HOLEPUNCH_ABORTED, 2026-12-30 14:05\.$/.test(text)) throw new Error('copied details: ' + text)
    await t.js("document.querySelector('.panel .close').click()")
  } finally { handlers.set('worklet:call', real) }
}

// Screenshots and smoke checks of the Linked devices list with a second device,
// including Remove confirmation (PEAROFFICE_SMOKE_DEVICES_SHOT=<file>,
// -dark and -confirm added for extra shots).
async function devicesShot (t) {
  const file = process.env.PEAROFFICE_SMOKE_DEVICES_SHOT
  const { ipcMain } = require('electron')
  const handlers = ipcMain._invokeHandlers
  const real = handlers && handlers.get('worklet:call')
  if (!real) return
  let removedFake = false
  const fakeKey = 'f'.repeat(64)
  handlers.set('worklet:call', async (e, method, args) => {
    if (method === 'app:removeDevice' && args && args.deviceKey === fakeKey) {
      removedFake = true
      return { ok: true }
    }
    const out = await real(e, method, args)
    if (method !== 'app:devices' || removedFake) return out
    return [...out, { deviceKey: fakeKey, name: 'Pixel 9', kind: 'phone', thisDevice: false, online: false, lastSeen: Date.now() - 3 * 3600 * 1000, files: 2 }]
  })
  try {
    await t.js("document.querySelector('.panel .close').click()")
    await t.openSettings()
    await t.js("document.querySelector('.panel .settings-devices').click()")
    await t.waitFor('two devices', "document.querySelectorAll('.linked-devices .device-row').length === 2")
    if (file) {
      await t.js("document.documentElement.dataset.theme = 'light'")
      await t.shot('PEAROFFICE_SMOKE_DEVICES_SHOT', 300)
      await t.js("document.documentElement.dataset.theme = 'dark'")
      process.env.PEAROFFICE_SMOKE_DEVICES_SHOT_DARK = file.replace(/(\.png)?$/, '-dark.png')
      await t.shot('PEAROFFICE_SMOKE_DEVICES_SHOT_DARK', 300)
      await t.js("document.documentElement.dataset.theme = 'light'")
    }
    // Remove button opens confirmation; Cancel closes it; Confirm removes the device.
    await t.js("document.querySelector('.linked-devices .danger-icon').click()")
    await t.waitFor('remove confirmation', "!!document.querySelector('.popup') && document.querySelector('.popup').textContent.includes('Pixel 9')")
    if (file) {
      process.env.PEAROFFICE_SMOKE_DEVICES_SHOT_CONFIRM = file.replace(/(\.png)?$/, '-confirm.png')
      await t.shot('PEAROFFICE_SMOKE_DEVICES_SHOT_CONFIRM', 300)
      await t.js("delete document.documentElement.dataset.theme")
    }
    await t.js("[...document.querySelectorAll('.popup button')].find((b) => b.textContent.trim() === 'Cancel').click()")
    await t.waitFor('confirmation cancelled', "!document.querySelector('.popup')")
    await t.js("document.querySelector('.linked-devices .danger-icon').click()")
    await t.waitFor('remove confirmation again', "!!document.querySelector('.popup')")
    await t.js("document.querySelector('.popup button.danger').click()")
    await t.waitFor('device removed from list', "document.querySelectorAll('.linked-devices .device-row').length === 1")
    await t.js("document.querySelector('.panel .close').click()")
  } finally {
    handlers.set('worklet:call', real)
  }
}
