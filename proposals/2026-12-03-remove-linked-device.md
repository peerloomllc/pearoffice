# Removing a linked device

**Status:** draft, waiting for Tim's review.

**Goal:** let a person remove an old or unwanted device from Settings > Devices so it drops off their Linked devices list across all their devices and signs out when it comes online, while stating clearly right beside the list that a lost or stolen device cannot be forced off without a new identity.

**Tier:** T3. Adds a new message on `pearoffice/own-devices/1`, a new section in the keyring and remote sign-out (clearing local files and generating a fresh identity on the removed device when it hears it was removed). File wire format, invites, roles and crypto primitives stay unchanged.

## What the user sees

In **Settings > Devices**:

- **Remove button on other devices.** Each row except "This device" gets a **Remove** button beside Rename.
- **Confirmation.** Clicking Remove asks to confirm, naming the device:
  - Removing it drops it from your Linked devices list and, when that device is online, signs it out and removes this identity's files from it. Your other devices keep your files.
  - Honest caveat: because linked devices share one identity, a lost or stolen device can ignore this request. To truly cut off a lost device, ask each file's owner to remove you and invite you again under a new identity.
- **Note under the list.** Move the existing lost-device note up so it sits directly under the Linked devices list (instead of at the bottom under Recovery phrase), covering both what Remove does and what to do if a device is lost.
- **On the removed device.** After it clears its files, replaces its identity and restarts, it shows a one-time notice: "This device was removed from your linked devices. Its local copies of those files were removed; your other devices still have them."

## Records and sync

Because a device's `device/<writerKey>` records stay in old files forever, removing a device is stored as a personal record per `deviceKey` (the device's Hyperswarm public key), the same shape as folders and tags.

- **Local record (`localDb`):** `deviceRemoved:<deviceKey>` -> `{ at, removed }`, where `removed` is `true` when removed and `false` if re-linked later.
- **List filtering (`devices.js`):** `list()` skips any `deviceKey` whose record has `removed: true`.
- **Merge rule:** per `deviceKey`, the later `at` wins; on an equal `at`, `removed: true` wins. Local writes use `at = Math.max(now(), prev.at + 1)` so a local action always beats what it replaces.
- **Retention:** `removed: true` records do **not** expire after 30 days, because old files still carry the removed device's `device/<writerKey>` records. Capped at 200 records in the keyring (keeping the newest if exceeded). `removed: false` records expire after 30 days like other tombstones.
- **Between your devices (`ownDevices.js`):**
  - New JSON message on `pearoffice/own-devices/1`: `{ t: 'removedDevices', devices: { <deviceKey>: { at, removed } } }`, sent right after `hello` and whenever a device is removed or re-linked.
  - If the peer (`ch.peer`) is already marked `removed: true` locally, send only `{ t: 'removedDevices', devices }` and skip sending `files`, `folders` and `tags`.
- **Keyring backup (`keyring.js`, `keyringSync.js`, `restoring.js`):**
  - New `removedDevices` section in the keyring, cleaned and merged with the same rule.
  - A recovery-phrase restore keeps old removed devices hidden.
  - An offline device that is never online at the same time as your other devices still learns it was removed on its next seeder keyring sync (open question 2).
- **Re-linking a previously removed device (`linking.js`):**
  - When Device A welcomes Device B, A writes `deviceRemoved:<B>` = `{ at: Math.max(now(), prev.at + 1), removed: false }`, includes `removedDevices` in `welcome` and broadcasts the change to connected devices.
  - B stores `removedDevices` before restarting. Because the re-link record has a strictly higher `at` than the earlier removal, a third offline device carrying the stale `removed: true` cannot falsely sign B out later.

## How the removed device signs itself out

When a device merges a `removedDevices` update where `deviceKey === myKey()` and the winning state is `removed: true`, it runs a single-flight sign-out:

1. Stop `ownDevices`, `keyringSync` and `seeding` so it does not write back to the old keyring or ask seeders to drop files.
2. Remove every local file with the existing `removeFiles` cleanup (`deleting.removeLocal` plus `del('removed:' + id)`).
3. Clear identity-scoped `localDb` entries: `folder:*`, `place:*`, `tag:*`, `tagged:*`, `seeders:*`, `profile`, `keyring:local`, `restore:status`, `link:pending`, `devices:*`, `deviceSeen:*` and `deviceRemoved:*`.
4. Generate a fresh 16-byte random root (`sodium.randombytes_buf`) and write the new `phrase:root` and `identity` (`identityFromRoot(root)`).
5. Write `app:unlinkedNotice` in `localDb` (and mark onboarding done so it opens straight to the empty file list with the notice instead of the first-run tour).
6. Emit `app:unlinked` to the shell. `desktop/main.js` and `mobile/App.js` handle `app:unlinked` with the same worklet restart and window/WebView reload as `app:restart`, so even a desktop app hidden in the tray restarts cleanly. Because step 4 writes the new identity before emitting, a crash or exit mid-restart still boots into the fresh identity on next launch.

## Security limits

A lost or stolen device kept offline or running modified code still holds the identity secret and its local file copies, so Remove cannot force it off. The UI states this directly under the Linked devices list and in the Remove confirmation. If the removed device was paired directly with a seeder, dropping its local `seeders:*` stops it talking to the seeder, and it can also be forgotten from the seeder's Paired devices list.

## Compat

- Older builds ignore the unknown `removedDevices` message on `own-devices` and drop the unknown `removedDevices` section when writing the keyring (same as `folders` and `tags`).
- An older build that is removed disappears from newer devices' lists, and signs itself out only once updated. If an older build writes the keyring, a newer device restores `removedDevices` on its next keyring write.
- File views (`device/<writerKey>`) do not change.

## Verify

- **Unit tests:** `removedDevices` validation, merge order, ties favoring `removed: true`, no 30-day drop for `removed: true`, 200-entry cap and keyring seal/open/merge round trip with and without `removedDevices`.
- **Engines over test DHT:**
  - Online removal: A removes B -> B drops off A's list, B clears its local files and rotates to a fresh identity, A's files stay intact.
  - Offline removal via peer: A removes B while B is offline -> B connects later, receives `removedDevices` without new files and signs out.
  - Offline removal via seeder keyring: A removes B, syncs keyring to seeder and closes -> B syncs keyring from seeder and signs out.
  - Re-link after removal: A removes B, B resets, A links B again -> a third device C with the stale removal comes online and does not sign B out.
  - Auth boundary: a different identity cannot trigger sign-out (`own-devices` `checkHello` and AEAD keyring reject it).
- **Desktop smoke:** Settings > Devices shows the note under Linked devices, Remove on another device (and not on "This device"), confirmation text and the post-removal notice.
- **Virtual device:** link desktop and Android emulator (or two desktop instances), remove one from the other and confirm sign-out and notice.

## Rollback

Hide the Remove button in `DevicesPanel.jsx` and stop acting on `removedDevices` in `devices.js`. Existing files and identities stay untouched; `deviceRemoved:*` records sit unused.

## Open questions

1. **Other devices only, or unlink this device too?** Recommended: other devices only for now, to avoid accidentally wiping a device whose files are not backed up elsewhere. Unlinking this device can follow later using the `link:filesHere` warning.
2. **Sign out via seeder keyring too, or direct device-to-device only?** Recommended: both, so removing a device works even if the two devices are never online at the same time.
