// Text written by another device, as the app shows it: always a string (what
// is not text is left out) and never longer than `max`.

const TITLE_MAX = 200
const NAME_MAX = 60 // a person's name (membership.js cleanName)

function shownText (value, max = TITLE_MAX) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

// What a call about a file this device does not have fails with.
const NOT_HERE = 'This file is not on this device.'

module.exports = { shownText, TITLE_MAX, NAME_MAX, NOT_HERE }
