// Invite links (src/worklet/membership.js, inviteLink) in both forms:
//   pearoffice://join?<fields>
//   https://peerloomllc.com/office/join#<fields>
// The app makes the first one. The second opens the app from any chat; its
// fields sit after the #, which a browser does not send to the website. It is
// read from this version on, so that the next one can make it (TODO.md).

const INVITE_PREFIXES = ['pearoffice://join?', 'https://peerloomllc.com/office/join#', 'https://peerloomllc.com/office/join/#']

const isInvite = (url) => INVITE_PREFIXES.some((p) => String(url).startsWith(p))

// The fields of the invite in `text`, which can be the whole message it came
// in (SharePanel.jsx, Send), or null.
function inviteFields (text) {
  const m = /(?:pearoffice:\/\/join\?|https:\/\/peerloomllc\.com\/office\/join\/?#)(\S+)/.exec(String(text))
  return m ? new URLSearchParams(m[1]) : null
}

module.exports = { INVITE_PREFIXES, isInvite, inviteFields }
