# Choosing where an installed copy keeps its data

**Status:** approved by Tim 2026-12-01 (PR #298): Windows only, and the old
folder is removed at once after every file is checked.

**Goal:** on Windows, an installed PearOffice can keep its files, settings
and cache in a folder you choose (another drive, for example) instead of
AppData, and moving there carries everything along. Asked for by Tim
2026-12-01, part 2 of "portable installation, select the install drive, no
junk in AppData". Part 1 (PR #297) shipped the portable zip and an
installer that asks where to install.

**Tier:** T2. One new saved setting outside the data folder and a step that
moves a person's data on disk. No wire, key, crypto or membership change:
the store, identity and files are the same bytes in another place.

## How it works

- **Settings > This computer > Data folder** shows where PearOffice keeps
  its data, with **Change...**. Windows only; Mac and Linux keep theirs as
  now (open question 1). Not shown in the portable copy, which keeps its
  data beside it already.
- **Change...** opens a folder picker. The folder must be empty (or not
  exist yet) and on a drive with room for the current data plus 10%.
  PearOffice says how much it will copy, then asks to restart.
- **The pointer.** The choice is written to one small file,
  `%APPDATA%\pearoffice-desktop\data-location.json`:
  `{ "path": "D:\\PearOffice Data", "moveFrom": "<old path>" }`. It has to
  sit somewhere fixed, since it says where everything else is. It is the
  only thing left in AppData; Electron's own folders (userData, session,
  crash dumps, logs, temp) and the worklet's data all go under the chosen
  folder, the same layout as the portable copy (`desktop/portable.js`).
- **Moving, on the next start**, before the worklet or Electron opens
  anything: copy every file from the old folder to the new one, check
  every file's size, then drop `moveFrom` from the pointer. Only then is
  the old folder removed (open question 2). If any step fails, the pointer
  goes back to the old folder, the half-made copy is removed, and the app
  starts as before and says why the move did not work. Nothing is deleted
  until the copy is complete.
- **A missing folder is never replaced by an empty one.** If the chosen
  folder is gone at start (a drive unplugged or renamed), PearOffice does
  not start fresh, which would make a new identity. It shows a window: the
  folder it expected, **Try again** and **Use the default folder** (which
  says that files there will be different, and only then switches the
  pointer back).
- **Updates** keep the pointer: the installer never touches AppData, and
  the new version reads the same file.
- **Uninstalling** leaves the data folder and the pointer, as it leaves
  AppData today.

## Compat and rollback

- An older build does not read the pointer. Going back to one after a move
  would show an empty PearOffice (a new identity) until the data is moved
  back. The release notes say so; moving back is Change... to the AppData
  folder before going back.
- Rollback of the code: revert. A person who moved keeps a working copy as
  long as they stay on a build that reads the pointer.

## Verify

- Unit tests (`test/data-folder.test.js`) on temp folders: pointer read
  and written; a move copies every file and only then clears `moveFrom`; a
  failed copy (a file made unreadable) leaves the old folder in use and
  the copy removed; a missing folder is reported, never created empty.
- Desktop smoke part `data-folder`: pick a new folder (the picker answered
  by the smoke helper), restart, the same files and name are there, the old
  folder is gone (or kept, per question 2).
- Windows VM: install, make a file, move to another drive letter (a second
  virtual disk), restart, the file is there; unplug the disk, start, the
  missing-folder window; plug back, Try again.

## Open questions

1. Windows only, or the same option on Mac and Linux? Recommended: Windows
   only for now, since that is the ask and the AppData question is
   Windows-specific; the code works on all three if wanted later.
2. After a successful move, remove the old folder at once, or keep it until
   you press **Remove the old copy** in Settings? Recommended: remove it at
   once after every file is checked, so nothing is left behind, which is the
   point of the change.
