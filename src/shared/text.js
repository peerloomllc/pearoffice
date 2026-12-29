// Text written by another device, as the app shows it: always a string (what
// is not text is left out) and never longer than `max`.

const TITLE_MAX = 200
const NAME_MAX = 60 // a person's name (membership.js cleanName)

function shownText (value, max = TITLE_MAX) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

module.exports = { shownText, TITLE_MAX, NAME_MAX }
