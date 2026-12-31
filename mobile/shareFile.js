// The copy of a file that the share screen needs (Export, Save as PDF). Each
// one gets a folder of its own, named after the time, and does not stay longer
// than it has to. As in PearNote (src/shareFile.ts).

import { Platform } from 'react-native'
import * as FileSystem from 'expo-file-system/legacy'
import * as Sharing from 'expo-sharing'

const CACHE = FileSystem.cacheDirectory
const DIR = CACHE + 'shared/'
// Android says that sharing is done as soon as an app is picked, while a mail
// app may read the file only when the mail is sent. So the copy stays this
// long there.
const KEEP_MS = 60 * 60000

const list = (dir) => FileSystem.readDirectoryAsync(dir).catch(() => [])
const remove = (uri) => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})

// name: the file's name. write(uri): puts the file there.
export async function shareFile (name, write, options) {
  const dir = DIR + Date.now() + '/'
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true })
  let shared = false
  try {
    const uri = dir + name
    await write(uri)
    await Sharing.shareAsync(uri, { dialogTitle: name, ...options })
    shared = true
  } finally {
    if (!shared || Platform.OS === 'ios') await remove(dir)
  }
}

// The copy a picker made of a file, once it is read.
export async function dropCopy (uri) {
  if (String(uri).startsWith(CACHE)) await remove(uri)
}

// At the start and when the app comes back to the front.
export async function clearOldShared () {
  for (const made of await list(DIR)) {
    const age = Date.now() - Number(made)
    if (!(age >= 0 && age < KEEP_MS)) await remove(DIR + made)
  }
}

// At the start only: what 1.1.19 and older kept beside the other temporary
// files, and copies from an import or a PDF that did not finish.
const EXPORTED = /\.(xlsx|ods|csv|json|docx|odt|epub|md|txt|html|pdf|pptx|odp|png|jpe?g|webp|gif|svg)$/i
export async function clearLeftovers () {
  for (const name of await list(CACHE)) if (EXPORTED.test(name) && !name.startsWith('ExponentAsset-')) await remove(CACHE + name)
  for (const dir of ['Print', 'DocumentPicker', 'ImagePicker']) await remove(CACHE + dir)
}
