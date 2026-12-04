# New files reach your other devices through the seeder

**Status:** approved by Tim 2026-12-04, with the open question answered: every keyring change skips the one-minute gap.

**Goal:** a file made on one of your devices shows up on your other linked devices even when the two are never open at the same time, as long as you have a seeder.

**Tier:** T2. Devices act on data they already fetch from the seeder (the keyring) in a new way. No new messages, no change to the keyring, files, invites or the seeder.

## What happens today

Reported in peerloom-seeder #24 (2026-12-04): a phone and a laptop, linked, with a seeder. A file made on the phone never appears on the laptop unless both apps are open at once.

- Your devices tell each other about new files directly (`ownDevices.js`, proposals/2026-10-07-own-devices-files.md). That only works while both are online.
- Each device also keeps your encrypted file list, the keyring, on your seeders (`keyringSync.js`). It writes changes there within about a minute and reads the seeder's copy every minute.
- When it reads the keyring, a running device takes in folders, tags and removed devices. It does not open files listed there that it does not have. Only a restore from the recovery phrase does that (`restoring.js`).

So the laptop has the new file's keys in hand every minute and ignores them.

## Design

1. When `keyringSync` merges in a keyring from a seeder (in `pull` and in `write`), it hands the files it lists to `ownDevices.take`, the same call a restore and a direct hello use.
2. `take` already skips a file this device has, removed, saw deleted or saw move away, and one with a join under way. Nothing new is needed there, so a file you removed on the laptop is not brought back.
3. Before opening, each new file is pointed at the seeders that hold the keyring (`seeding.hint`), as the restore does, so it can open while the device that made it is offline.
4. Every keyring change is written without the one-minute gap, so a file made just before the app closes still gets onto the seeder. The short settle (a few seconds, so a burst of changes is one write) stays.

## Risks

- A file made on a lost device reaches your other devices this way too. That is already true when both are online; it widens when, not what.
- A device that has been off for a long time may open several files at once when it comes back. Each opens like a joined file, in turn.

## Compat

Older builds keep today's behavior. A newer device writes the same keyring, so mixed pairs work, with the older one getting files only when both are online.

## Verify

- Engines over the test DHT with a seeder: two linked devices, never online together. A file made on the first while the second is off is listed on the second within a minute of it coming back, and opens with its content.
- A file removed on the second is not brought back by a later keyring read.
- `npm run verify`.
- Desktop and the emulator, linked, with the Linux seeder: make a file on one, close it, open the other.

## Rollback

Revert the PR. Files already opened this way stay, as any joined file does.

## Decided 2026-12-04

1. Every change skips the one-minute gap, not only new files (Tim).
