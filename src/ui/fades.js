// A phone's scrolling row: which edges have tools hidden past them. The
// scroll watch goes on once: an empty data attribute reads as false, so an
// earlier version added another watch on every scroll, each of which added
// more, until the page froze (iPhone, 2026-12-02).
const watched = new WeakSet()
export function fades (el) {
  if (!watched.has(el)) {
    watched.add(el)
    el.addEventListener('scroll', () => fades(el), { passive: true })
  }
  const max = el.scrollWidth - el.clientWidth
  el.toggleAttribute('data-fade-start', max > 1 && el.scrollLeft > 1)
  el.toggleAttribute('data-fade-end', max > 1 && el.scrollLeft < max - 1)
}
