// Entry for the mobile WebView build. Sets up window.pearoffice on top of the
// React Native WebView bridge, then starts the same UI as the desktop.
//
//   UI -> shell:  ReactNativeWebView.postMessage({ id, method, args })
//   shell -> UI:  window.__psResponse({ id, result | error })
//                 window.__psEvent(name, data)

if (!window.pearoffice) {
  let next = 0
  const pending = new Map()
  const subs = new Map()
  window.__psResponse = (msg) => {
    const p = pending.get(msg.id)
    if (!p) return
    pending.delete(msg.id)
    if (msg.error) p.reject(new Error(msg.error))
    else p.resolve(msg.result)
  }
  window.__psEvent = (name, data) => {
    for (const fn of subs.get(name) || []) { try { fn(data) } catch {} }
  }
  window.pearoffice = {
    platform: 'mobile',
    os: window.__pearPlatform, // 'android' or 'ios', set by the shell
    call (method, args) {
      return new Promise((resolve, reject) => {
        const id = ++next
        pending.set(id, { resolve, reject })
        window.ReactNativeWebView.postMessage(JSON.stringify({ id, method, args: args || {} }))
      })
    },
    on (event, fn) {
      if (!subs.has(event)) subs.set(event, new Set())
      subs.get(event).add(fn)
      return () => subs.get(event).delete(fn)
    }
  }
}

// An iPhone zooms in by itself on text under 16 px that gets the focus, such as
// a document's. Zooming is off for that moment.
if (window.__pearPlatform === 'ios') {
  const view = document.querySelector('meta[name="viewport"]')
  const own = view.content
  let timer = null
  document.addEventListener('focusin', (e) => {
    if (!e.target.isContentEditable || window.visualViewport.scale > 1.01) return
    view.content = own + ', maximum-scale=1'
    clearTimeout(timer)
    timer = setTimeout(() => { view.content = own }, 1000)
  })
}

require('./main.jsx')
