# Refuse admits from removed devices

**Status:** approved by Tim 2027-01-01.

**Goal:** stop your own devices from admitting a device you marked removed in `removedDevices`, whether it asks on the join channel or through the seeder keyring.

**Tier:** T3. Touches device admission and access gating. File wire format, `deviceProof`, roles and `applyMembershipOp` stay unchanged.

## Context

In PR #310 (`proposals/2026-12-03-remove-linked-device.md`), removing a linked device records `deviceRemoved:<deviceKey>` -> `{ at, removed: true }`, syncs it over `pearoffice/own-devices/1` and stores it in the encrypted keyring. A removed device that runs current code signs itself out once it hears the removal.

Until it hears that removal (for example while offline), it still holds your identity key and its `deviceProof` passes signature checks. Neither `takeDevice` (`src/worklet/join.js`, used by both the join channel and `keyringSync.js` via `admitDevice`) nor `letIn` checks `removedDevices`. This is open question 1 from PR #335 (`proposals/2026-12-08-edit-access-via-seeder.md`) and GitHub #334.

`applyMembershipOp` (`src/worklet/membership.js`) runs on every member's copy of a file and must produce the same result everywhere, so it must not read local `removedDevices`. The refusal belongs in `src/worklet/join.js` before your own devices append `admit` or send `welcome`.

## Scope

What changes:
- `src/worklet/join.js`: accept `getDevices = () => null` in `createJoinService`, add a helper that checks `removedDevices` for your own identity, and refuse matching requests in `takeDevice`, `takeClaim`, `letIn` and `letInOld`.
- `src/worklet/engine.js`: pass `getDevices: () => devices` to `createJoinService`.
- Tests in `test/` covering the new checks over the test DHT and keyring path.

What does not change:
- `src/worklet/membership.js`: `deviceProof` and `applyMembershipOp` stay unchanged.
- `src/worklet/keyring.js` and `src/worklet/keyringSync.js`: keyring format and `handleAdmits` stay unchanged.
- UI and `ownDevices.js`: existing warnings and `removedDevices` sync stay unchanged.
- Already-admitted writers on existing files stay writers until a file moves to fresh keys.

## Design

### 1. Checking whether a request is from a removed device

Add `isRemovedDevice(sheetId, { identity, writerKey, node })` inside `createJoinService`:

1. Get `devices = getDevices()`. If missing, or if `identity !== hex(engine.identity.publicKey)`, return `false`.
   Scoping to your own identity matters because `signOutSelf` keeps `swarmIdentity` (`deviceKey`) when generating a fresh identity. A wiped device that starts over with a new identity can share the old `deviceKey` and must not be blocked when invited under that new identity.
2. If `node` is provided (live join channel) and `await devices.isRemoved(node)` is true, return `true`. This catches unmodified removed devices on older files with random Corestore writer keys over a live connection.
3. Read `removed = await devices.allRemoved()`. Using `seed = engine.identity.secretKey.subarray(0, 32)` and `mv = engine.store.manifestVersion`, for each `[dk, rec]` where `rec.removed === true`:
   if `writerKey && m.derivedWriterKey(seed, dk, sheetId, mv) === writerKey`, return `true`.
   This catches every file created, joined or moved since PR #351 (`derivedWriter: true`) on both live connections and `keyring.admits`.

### 2. Where the check runs in `src/worklet/join.js`

- `onMessage`: pass `node = hex(mux.stream.remotePublicKey)` into `takeClaim` and `takeDevice`.
- `takeDevice(sheetId, msg, node)`: after verifying the proof and before appending `admit`, return early (and log) if `await isRemovedDevice(sheetId, { identity: d.identity, writerKey: d.writerKey, node })`. This also covers `admitDevice` called by `keyringSync.js`.
- `takeClaim(sheetId, msg, node)`: when `claim.identity` is already listed, pass `node` through to `takeDevice(sheetId, { device }, node)`.
- `letIn(sheetId, invite, { claim, device, here }, node)`: after `validAsk` passes and before `list` or `takeDevice`, if `await isRemovedDevice(sheetId, { identity: claim.identity, writerKey: claim.writerKey, node })`, return a reject reason (`ENDED`) so a removed device does not get a `welcome` with a moved file's encryption key.
- `letInOld(sheetId, invite, { identity: who }, name, node)`: if `who === hex(engine.identity.publicKey)` and `await devices.isRemoved(node)`, return `ENDED` instead of `null`. (`letInOld` itself is scheduled for deletion once 1.1.20 has been out for a few weeks.)

### 3. Re-linking, restoring and `keyring.admits`

- Re-linking (`linking.js`) or restoring from the recovery phrase (`restoring.js`) calls `devices.unremove(deviceKey)`, which writes a newer `removed: false` record. Both `isRemoved` and `allRemoved` stop treating that device as removed right away.
- Refused entries in `keyring.admits` are left alone instead of marked `removed: true`. That way, if a device was just re-linked and another device has not received `removed: false` yet, the request is not suppressed while waiting for sync. Unclaimed requests still expire after 30 days and stay capped at 200.

## Security limits

Accepted by Tim on 2027-01-01 as documented limits:

1. **Other people who can edit.** Collaborators do not have your `removedDevices` list or `identitySeed`, so they cannot tell which of your devices you removed and will still admit it if it asks them on the join channel.
2. **A modified app holding your identity.** Any app running changed code with your identity secret can pick a new `deviceKey` and bypass `removedDevices`. True cut-off still requires removing yourself from each file and being re-invited under a new identity, as Settings > Devices already states.
3. **Older pre-PR-#351 files through the keyring.** Without changing `deviceProof` to include `deviceKey`, a file opened before PR #351 with a random Corestore writer key cannot be matched by `derivedWriterKey` when asking through `keyring.admits` (it is still blocked on the live join channel by `node`, and unmodified current apps sign themselves out when pulling the keyring).

## Compat

- Wire protocol, `deviceProof`, keyring schema and Autobase view apply rules do not change.
- Older builds behave the same as before and can still talk to newer builds.
- Newer builds refuse admits from removed devices without causing view forks.

## Verify

- Unit and engine tests (over the test DHT with a seeder):
  - Removed device asking over the live join channel for a `derivedWriter` file is refused and not added to `device/`.
  - Removed device leaving a proof in `keyring.admits` for a `derivedWriter` file is refused when another linked device syncs the keyring.
  - Removed device asking live with a random legacy writer key is refused by `node`.
  - Removed device trying `letIn` for a file where your identity is already listed receives a reject instead of `welcome`.
  - A wiped device with the same `deviceKey` under a different identity is still accepted.
  - A device re-linked (`removed: false` with newer `at`) is admitted again.
  - Another member's device is unaffected.
- Canonical verify gate: `npm run verify`, wrapped in `systemd-run --user --scope -q -p MemoryMax=20G -p MemorySwapMax=0`, once a suite build slot is available.

## Rollback

Revert the PR. No persisted record format, file view or wire message changes, so existing identities, `deviceRemoved:*` records and already-admitted devices remain valid.

## RCA readiness

If a legitimate linked device is wrongly refused admission, check join logs for the removed-device skip line and inspect `deviceRemoved:<deviceKey>` on the admitting device for a stale `removed: true` record (for example before a re-link's `removed: false` synced). Recovering needs no data repair: re-syncing `own-devices` or the keyring updates `deviceRemoved:<deviceKey>` and admits the device on the next retry.

## Decisions (2027-01-01)

1. Accept both known limits (other editors and modified apps holding your identity) as documented limits. This change is a safety net for ordinary removed devices before they sign themselves out.
2. Keep `deviceProof` unchanged. Detect removed devices with `derivedWriterKey` plus the live connection key (`node`).

## Open questions

None.
