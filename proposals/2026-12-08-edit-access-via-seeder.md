# Edit access for your other devices through the seeder

**Status:** approved by Tim 2026-12-08. Open question 1 (refusing removed devices) stays a separate change.

**Goal:** a file that reaches one of your linked devices through the seeder becomes editable there without your devices having to be open at the same time, as long as you have a seeder.

**Tier:** T2. A new persisted field in the keyring, which older builds drop. Who may edit does not change: the existing `admit` op and its checks decide, as today. It touches who gets write access, so read it as close to T3; it stays T2 because no rule, key or message format changes.

## What happens today

Reported in pearoffice #334 (2026-12-08), after peerloom-seeder #24 was fixed in 1.1.11 (PR #316): a laptop and a phone, linked, with a seeder, both on 1.1.12. A document made on the laptop, laptop closed, reaches the phone through the seeder, but the phone stays on "Getting edit access..." and read only. It becomes editable once both apps are open together.

- A device that opens a file it is not yet a writer of sends its signed device proof on the join channel every few seconds (`moves.followDevice`, `join.sendDevice`).
- Any owner or editor device that hears it appends `admit` (`join.takeDevice`), which adds the device as a writer (`membership.js`).
- That needs a writer of the file online at the same time. With the laptop closed, nobody hears the phone.

## Design

1. The keyring gains `admits: { <sheetId>: { <writerKey>: { proof, at } } }`. `proof` is the same `deviceProof` the device sends on the join channel, signed by your identity.
2. When `followDevice` starts for a file, it also puts its proof in `admits` and writes the keyring (no one-minute gap, as for any keyring change since PR #316).
3. When a device merges a keyring (`keyringSync` `pull` and `write`), for each entry in `admits` on a file it can write, it runs the same checks as `takeDevice` (proof signed by a member's identity, device not yet known, this device an owner or editor, 30 s repeat guard) and appends `admit`. The seeder then carries the `admit` to the waiting device like any other edit.
4. Clean-up: an entry is dropped from `admits` on merge once its file lists `device/<writerKey>`, when the file is no longer in the keyring, or after 30 days. Capped at 200 entries, oldest dropped first, as `removedDevices` is.
5. Merging two keyrings keeps the union of `admits`, newer `at` winning per key.

Only your own devices read your keyring, so this lets your devices admit each other. Other people's devices still need a live meeting through the join channel, as today.

## Risks

- A lost device holds your identity, so its proofs pass the signature check, here as on the join channel today. The keyring route only adds a way to ask while your other devices are offline. A lost device that was removed (`removedDevices`) still signs with your identity; `admit` has no check for that today on either route. Open question 1.
- The keyring grows by one proof (about 300 bytes) per waiting file until it is admitted. The cap bounds it well under `MAX_BYTES`.
- Access still waits for some writer device to run once after the phone asks. Instant access with the creator off is the second proposal (below).

## Compat

Older builds ignore `admits` and drop it when they write the keyring. A newer device puts its pending entries back on its next write while it is still waiting (step 2 runs on each `followDevice` tick until admitted). A mixed pair works; an older writer device simply never answers through the seeder.

## Verify

- Engines over the test DHT with a seeder: two linked devices never online together. A file made on A while B is off; B opens it from the keyring and stays read only; A comes back alone and appends `admit`; B comes back alone and can write. Fails on main, passes here.
- A forged proof (wrong identity) in `admits` is skipped.
- An entry is cleaned up after the admit, and after its file is removed.
- `npm run verify`.
- Desktop and the PearOffice_Pixel_9 emulator, linked, with the Linux seeder: Rodrigo's steps, then close the phone, open the laptop alone for a minute, close it, open the phone.

## Rollback

Revert the PR. Devices already admitted stay writers, as after any `admit`. Leftover `admits` entries are dropped by older builds on their next keyring write.

## Next

A second proposal (T3) will cover adding your linked devices as writers when a file is made, so a new file is editable on them at once with the creator off. It needs per-file writer keys your devices can work out from your identity, and only covers devices linked before the file was made, so this one stays needed.

## Open questions

1. Should a writer device also refuse `admits` entries (and join-channel proofs) from a device in `removedDevices`? The proof carries `writerKey`, not `deviceKey`, so this would need the device key added to the proof. Recommended as a separate change, since it affects both routes.
