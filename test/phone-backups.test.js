// PearOffice's folder stays out of every phone backup and out of a direct
// move to a new phone (plugins/with-android-backup-exclusion.js,
// modules/backup-exclusion).

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const rules = require('../plugins/with-android-backup-exclusion')

const shell = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'App.js'), 'utf8')

test('Android: left out of the cloud backup and of a direct move', () => {
  const line = '<exclude domain="file" path="' + rules.STORE_DIR + '" />'
  for (const part of ['cloud-backup', 'device-transfer']) {
    const inside = rules.DATA_EXTRACTION_RULES.split('<' + part + '>')[1].split('</' + part + '>')[0]
    assert.equal(inside.includes(line), true, part)
  }
  assert.equal(rules.BACKUP_RULES.includes(line), true)
})

test('iPhone: the same folder is marked before the engine writes', () => {
  const mark = shell.indexOf("excludeFromBackup(dataDir + '/" + rules.STORE_DIR + "')")
  assert.equal(mark > 0 && mark < shell.indexOf("callWorklet('init'"), true)
})
