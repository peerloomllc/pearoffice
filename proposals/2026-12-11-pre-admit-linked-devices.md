# Add linked devices as writers when a file is made

**Status:** draft, awaiting approval.

**Goal:** when you create a file on one of your devices and close it, your other already-linked devices can edit that file as soon as they receive it from a seeder, without waiting for the creator device to come back online.

**Tier:** T3. Introduces deterministic per-file writer key derivation from the identity seed, adds a `keyPair` option to `@peerloom/core`'s Autobase mount path, adds a persisted `devices` map to the encrypted keyring and touches Autobase writer admission.

## What happens today

PR #336 (`proposals/2026-12-08-edit-access-via-seeder.md`) removed the need for two linked devices to be online at the same time, but it still needs a round trip through the seeder:

1. Laptop creates a file and closes.
2. Phone wakes up, pulls the file from the seeder, opens it read-only and writes a signed `admits` request to the keyring.
3. Laptop must open again at least once to read the keyring, append `admit` and push it to the seeder.
4. Phone receives the `admit` and finally becomes writable.

The reason Laptop cannot add Phone as a writer at step 1 is that Autobase derives each device's local writer key (`base.local.key`) from that device's random Corestore primary key. Laptop has no way to know what Phone's `writerKey` for the new `sheetId` will be until Phone opens the file.

## Design

### 1. Deterministic per-file writer keys

Each linked device already holds the shared 32-byte `identitySeed` (`identity.secretKey.subarray(0, 32)`) and its own persisted 32-byte `deviceKey` (`swarm.keyPair.publicKey` in `localDb` `swarmIdentity`).

For any `(identitySeed, deviceKey, sheetId)`:

```
writerSeed    = BLAKE2b-256(key = identitySeed, msg = "pearoffice/writer-key/1" || deviceKey || sheetId)
writerKeyPair = Ed25519.fromSeed(writerSeed)   // { publicKey, secretKey }
```

- Any linked device of the same identity can compute `writerKeyPair.publicKey` for every other linked device on a new `sheetId` while those devices are offline.
- Collaborators, seeders and observers do not have `identitySeed`, so writer keys stay unique per file and unlinkable across files, just as today.
- A device only ever opens an Autobase with its **own** derived `writerKeyPair`; it only uses another device's derived `publicKey` when appending `admit`.

### 2. Passing `keyPair` to Autobase (`@peerloom/core`)

Autobase v7.28.2 already accepts `keyPair` in its constructor options (`Autobase.getLocalCore` opens `store.get({ ...opts, keyPair })` instead of `store.get({ ...opts, name: 'local' })`).

- `@peerloom/core`'s `createGroup`, `joinGroup` and `mountBase` gain an optional `keyPair` parameter (or a `writerKeyPair(groupId)` hook on `createGroupEngine`).
- Each persisted group record in `localDb` (`groups:joined:<groupId>`) records `derivedWriter: true` when opened with a derived `keyPair`. Existing files without that flag keep opening with the legacy Corestore `local` core so upgrading never changes a device's writer key on already-opened files.

### 3. Active device registry in the encrypted keyring

Today, `devices.js` learns about linked devices from shared files and `ownDevices` hellos, and `keyring.js` tracks `removedDevices`. To make sure two newly linked devices know each other's `deviceKey` even before sharing a file:

- Add `devices: { <deviceKey>: { at, v: 1 } }` to the encrypted keyring (merged by latest `at`, capped at 32 entries, entries present in `removedDevices` with `removed: true` filtered out).
- Each device registers its own `deviceKey` in `keyring.devices` on startup (when it has not been removed) and on linking.

### 4. Pre-admitting linked devices at file creation

When a device creates a new file (sheet, doc, slides or media) or rotates keys via `move`:

1. It opens the new base with its own derived `writerKeyPair` (recording `derivedWriter: true`).
2. Alongside `foundingOps`, it loops over active linked devices in `keyring.devices` (excluding itself and any device marked `removed: true` in `removedDevices`).
3. For each linked device, it derives `writerKey = deriveWriterKeyPair(identitySeed, deviceKey, sheetId).publicKey`, builds a signed `deviceProof({ sheetId, identity, writerKey })` and appends an `admit` op.
4. When a linked device later learns about the file from the seeder or `ownDevices`, it checks whether its derived `writerKey` is already in `device/<writerKey>` (or simply opens any newly received file with `derivedWriter: true`). As soon as the initial blocks replicate from the seeder, `base.writable` is immediately `true` and the file is editable with the creator offline.

Files created for devices linked **after** the file was made (or restored from a recovery phrase, which mints a new `deviceKey`) continue to use PR #336's keyring `admits` flow and the live join channel.

## Indexer and quorum trade-off

Today, `membership.js` admits every owner and editor device with `base.addWriter(key, { indexer: true })`.

- **Option A - Non-indexer pre-admits (`{ indexer: false }`):** pre-admitted offline devices can append edits immediately and replicate through the seeder, while the creator stays the sole indexer (quorum 1) so checkpoints keep advancing while other devices are offline. If the creator is ever lost, `tidy up` (key rotation) creates a fresh base with the surviving device as founder/indexer. Because older builds would replay `admit` with `{ indexer: true }` and fork consensus, Option A requires a new op type (e.g. `preAdmit`) and a membership/wire version bump (or guarding so older builds open read-only).
- **Option B - Reuse existing `admit` (`{ indexer: true }`):** zero wire-protocol or consensus changes; older builds replay it identically. With 2 devices and 1 offline, both can still append and sync edits, but checkpoint finalization (`base.signedLength`) waits until a quorum of indexers is online (with 3+ linked devices and only 1 online, compaction/checkpointing waits until 2 are online).

See Open Question 1 below.

## Risks

- **Shared derivation secret:** because `writerSeed` is derived from `identitySeed`, any linked device technically has enough information to compute another linked device's `writerKeyPair.secretKey`. In PearOffice's threat model, all linked devices already share `identitySeed` and identical identity signing keys. Code must still enforce that a device only ever opens its own `deviceKey`'s `writerKeyPair` so it can never accidentally fork another device's Hypercore.
- **Upgrading existing installs:** if a device accidentally switches from legacy `local` core to derived `keyPair` on an already-opened file, it would lose write access until re-admitted. Persisting `derivedWriter: true` per group in `localDb` prevents this.
- **Removed devices:** a removed device whose removal has not yet synced to the creator could be pre-admitted on a newly created file. Pulling the keyring before file creation is already normal, and removing a device rotates keys on existing files.
- **Corestore / Hypercore reuse:** opening a core by explicit `keyPair` in Corestore must be tested across restarts, `tidy up` (key rotation) and Bare on desktop and mobile.

## Compat

- **Keyring `devices` field:** older builds ignore and drop unknown keyring fields on write; newer devices re-add their own `deviceKey` on startup and merge, just like `admits` in PR #336.
- **Option B (`admit`):** fully backward compatible on the wire; older builds see the pre-admitted devices as normal admitted devices.
- **Option A (`preAdmit` with `indexer: false`):** requires older builds not to mis-apply the op (bump sheet/doc/slides version or require upgrade to edit).

## Verify

- Unit test for `deriveWriterKeyPair`: deterministic per `(identitySeed, deviceKey, sheetId)`, distinct across different `sheetId` and `deviceKey`, matches under Node and Bare.
- Engine test over test DHT with a seeder: Laptop and Phone linked, Laptop creates a file while Phone is off, Laptop closes permanently, Phone wakes up alone, pulls the file from the seeder and **immediately writes an edit** without Laptop ever returning.
- Upgrade/compat test: a file opened before the change keeps using its legacy `local` core after restart; a new file uses `derivedWriter: true` and survives restart.
- Removed-device test: a device in `removedDevices` is not pre-admitted on newly created files.
- Fallback test: a device linked *after* the file was created still gets edit access via PR #336's keyring `admits` flow.
- `npm run verify` + live test on desktop and physical TCL phone / emulator with a seeder.

## Rollback

Revert the PR. Files already created keep working as long as `derivedWriter: true` is respected or the device falls back to re-admission via PR #336; pre-admitted devices already in `device/<writerKey>` remain valid writers.

## Open questions

1. **Indexer policy (Option A vs Option B):** should pre-admitted linked devices be added as `{ indexer: false }` via a new `preAdmit` op (keeps quorum 1 while offline, requires a version bump so older builds do not fork), or reuse existing `admit` with `{ indexer: true }` (zero wire-protocol changes, full compatibility with older builds, checkpoints wait for quorum when multiple devices are offline)?
2. **Scope of pre-admission:** should pre-admission run only on new file creation and key rotation (`move`), or also when joining a shared file as an editor? (Recommended: file creation and `move` first; joining as an editor can follow later since the inviter must already be online during an invite.)
3. **Device cap:** is capping `keyring.devices` at 32 active linked devices (oldest `at` dropped if exceeded) reasonable?
