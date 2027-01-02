# PearSheet - Decisions

Append-only, newest on top. Per Constitution §4.

## 2027-01-01 - Strict key checks for seeder and device records
Tier: T3. Approved by Tim 2027-01-01 (`proposals/2027-01-01-strict-seeder-device-key-checks.md`).
Context: Writer keys in `inviteUse`, `admit` and `role` check keys with `isKey` (requiring a string), while `deviceName`, `seeder` and `seederOff` used `HEX64.test(... || '')`, which coerces `[GOOD]` to a string. Found by reading during PR #377.
Decision: Switch `deviceName` (`r.deviceKey`, `r.writerKey`), `seeder` (`r.seederKey`) and `seederOff` (`r.seederKey`) in `src/worklet/membership.js` to `isKey`. Leave the other `HEX64.test` sites unchanged as scoped.
Compat: Valid records are unaffected; only coerced non-string keys such as `[GOOD]` would be accepted by older builds and skipped by newer ones.
Rollback: Revert the PR.

## 2027-01-01 - Implicit intersection (`@`) and legacy Excel imports
Tier: T2. Approved by Tim 2027-01-01 (`proposals/2027-01-01-implicit-intersection.md`).
Context: Older Excel files (2019 and earlier, plus `.xls`) place single-column or single-row references or named ranges where one value is expected (`=IF(DATES<=B1,1,2)`). Without `@`, PearOffice lifted and spilled the whole column, hitting the formula step limit in three versions of one real workbook.
Decision: Enable the `At` token in `fast-formula-parser` (`parsing.js` and `utils.js`) so `@ref` narrows a one-column or one-row reference to the single cell on the formula's row or column without reading the rest of the range (2D and out-of-range give `#VALUE!`; calculated arrays take `[0][0]`). Mark `@expr` single-value in `oneValue.js`, round-trip `_xlfn.SINGLE(...)` in `xlsxMap.js`, and on import of non-array Excel cells (`!cell.F && !cell.D`) insert `@` on multi-cell single-line references and workbook-wide names in scalar positions (matching Excel 365, skipping `SUMPRODUCT`, `LOOKUP` vector args and `AGGREGATE` options 14 to 19). Ignore sheet-local names and never add `@` to single-cell or 2D names.
Compat: Existing PearOffice formulas without `@` keep spilling as in Excel 365. Older builds (1.1.20 and earlier) cannot parse `@` and show `#ERROR!` for formulas using it until updated.
Rollback: Revert the PR; formulas already imported with `@` need re-import or manual edit to remove `@`.

## 2027-01-01 - Refuse admits from removed devices
Tier: T3. Approved by Tim 2027-01-01 (`proposals/2027-01-01-refuse-removed-device-admits.md`, PR #415, GitHub #334).
Context: A removed linked device still holds the identity key, so `takeDevice` (join channel and `keyring.admits`) and `letIn` accepted its proofs until it heard its removal and signed itself out. `applyMembershipOp` cannot read local `removedDevices` without forking Autobase views across peers.
Decision: Check `removedDevices` in `src/worklet/join.js` (passed via `getDevices` from `engine.js`) only when the request is for your own identity (because signing out keeps `swarmIdentity`), rejecting matches by live connection key (`node`) and by `derivedWriterKey` across `takeDevice`, `takeClaim`, `letIn` and `letInOld`. Leave `deviceProof`, `applyMembershipOp`, keyring schema and UI unchanged, and leave refused `keyring.admits` entries alone so a later re-link is not suppressed during sync lag. Accept as documented limits that other editors cannot see your removed devices and a modified app holding your identity can pick a new device key.
Compat: Wire format, keyring schema and Autobase view rules do not change.
Rollback: Revert PR #415.

## 2026-12-31 - Older function names work, and exported files carry the marks Excel needs
Tier: T1. Approved by Tim 2026-12-31.
Context: `NORMDIST`, `QUARTILE`, `RANK`, `STDEVP` and 32 other names from before Excel 2010 gave `#NAME?`, though Excel still takes them. A formula with `IFS`, `TEXTJOIN`, `STDEV.S` or another function newer than Excel 2007 was exported to .xlsx without its `_xlfn.` mark, and Excel shows `#NAME?` for it. A named range in an .ods was lost when the tab's name has a space or a sign.
Decision: An older name is worked out as the function that replaced it (`src/sheet/formula/older.js`), so limits, ranges and errors go by that one. They are not suggested while typing. The marks follow Microsoft's list ([MS-XLSX] 2.2.2), and in .ods the names LibreOffice writes itself, `LEGACY.CHIDIST` and the like included.
Measured: 220 public workbooks with Excel's own values: 63 more cells are right, none was lost. All 435 names, exported and read by LibreOffice: it knew 336 in .xlsx before and 424 now, in .ods 364 before and 433 now. Eight of the rest, such as `IMSINH`, it takes only without the mark that Excel needs. Not tried in Excel itself.
Alternatives: turn an older name into the newer one on import. A file would then come back from PearOffice with other formulas than it had.
Compat: Nothing stored changes. Until everyone has this version, 1.1.19 shows `#NAME?` for an older name.
Rollback: Revert the PR.

## 2026-12-31 - Basic functions give Excel's answers
Tier: T1. Approved by Tim 2026-12-31 (`../proposals/2026-12-31-pearoffice-import-and-lookups.md`, part 3).
Context: Comparing thousands of small formulas with LibreOffice showed wrong answers without an error, all of them from the libraries: `ROUNDUP(5,0)` was 6, `IF` took any cell as TRUE, `SUBTOTAL` counted other subtotals again, `MEDIAN` took text as 0, `EDATE` from January 31 gave March, `ISOWEEKNUM` read the date in the device's own timezone.
Decision: Excel's answer in each case, also where LibreOffice gives another (TRUE in a range does not count, text is compared without capitals). Numbers are rounded and compared at Excel's 15 digits (`src/sheet/formula/near.js`), so `ROUND(1.005,2)` is 1.01 and `0.1+0.2=0.3` is TRUE; a cell shown with two decimals follows the same rule. `INT` and `MOD` keep the full number, as in Excel.
The comparison stays: `test/fixtures/variations.js`, with the answers both agree on. `node scripts/variation-expectations.js` lists where they differ.
Measured: 220 public workbooks with Excel's own values: 64 more cells are right. 28 cells of one workbook were right only because two errors cancelled each other out.
Compat: Nothing stored changes. Until everyone has this version, a cell can look different in 1.1.19.
Rollback: Revert the PR.

## 2026-12-31 - An empty cell is 0, "" or FALSE, and short names are names
Tier: T1. Approved by Tim 2026-12-31 (`../proposals/2026-12-31-pearoffice-import-and-lookups.md`).
Context: `=B2=""` was FALSE for an empty B2, `ROUND`, `ABS` and others gave an error for one, a lookup that found one gave `#NULL!`, and since 2026-12-30 such an error is also the answer of every total over it. `=A1*tax` was 0 for a cell named `tax`, because one to three letters were read as a column, and `=SUM($A:$A)` was 0.
Decision: An empty cell is whichever of 0, "" and FALSE the formula needs, named directly or found by a function. One to three letters are a column only beside a colon, else a name; without such a name they give `#NAME?`.
A formula whose answer is an empty cell shows nothing, where Excel shows 0, as `=B2` always has here.
Measured: 220 public workbooks with Excel's own values, 132,929 formula cells: 329 more are right, none was lost.
Alternatives: only the lookups. The empty cell a lookup finds goes through the same comparison and the same functions as one named directly.
Compat: Nothing stored changes. Until everyone has this version, a cell can look different in 1.1.19.
Rollback: Revert the PR.

## 2026-12-31 - An imported cell that reads another workbook keeps its saved value
Tier: T1. Approved by Tim 2026-12-31 (`../proposals/2026-12-31-pearoffice-import-and-lookups.md`, part 1).
Context: PearOffice cannot open the other file, so such a formula gave `#REF!`, and since 2026-12-30 every total over it did too.
Decision: On import, a formula that reads another workbook, wholly or in part, is replaced by the value the file has saved for it, and a note says how many cells that were. If the saved value is an error, the formula stays. An empty text is kept as one (`'`), so comparisons with it stay right. In .xlsx and .ods.
Measured: 32 public workbooks with such links, 26,274 formula cells: 13,859 differed from the saved values, now 93.
Alternatives: keep the formula in a comment; ask for the other file.
Compat: Nothing stored changes. Files imported before keep their formulas.
Rollback: Revert the PR.

## 2026-12-30 - hypercore 11.43.2
Tier: T2 (the library that stores and encrypts everything). Approved by Tim 2026-12-30 (`../proposals/2026-12-30-pearoffice-totals-and-storage.md`).
Decision: hypercore 11.37.1 to 11.43.2 and hypercore-storage 3.3.1 to 3.6.0, as in the other apps. A core that is truncated and appended to in one batch, as Autobase does when it rewinds a view, now encrypts the new blocks with the new fork (hypercore 970c366), and the proofs in data from other devices are checked more closely (43aaf3d). Our two patches (`hypercoreSnapshotPatch.js`, `hypercoreEncryptionPatch.js`) are gone: the new version has both fixes. The native addons stay at the versions BareKit links, `rocksdb-native` at 3.17.2 through `overrides`.
Alternatives: only taking over the encryption fix as a third patch.
Compat: The stored format gets one new optional field, which 1.1.19 skips. Checked with 1.1.19 as owner, member and seeder in every mix: files sync both ways, also after edits made apart, and each version opens the other's data. The release notes still say that an older version may not open the data, since nobody promises that it always will.

## 2026-12-30 - An error in a cell is the answer of a total over it
Tier: T1. Approved by Tim 2026-12-30.
Context: SUM, AVERAGE, SUMPRODUCT and others left out a cell with an error, so a total could be too low without a sign. MAX, MEDIAN and others gave #VALUE! whatever the error was.
Decision: A function over cells gives the first error in them, by its own name, as in Excel (`src/sheet/formula/errors.js`). COUNT and COUNTA count past it, functions with a criterion look only at the cells that fit, and AGGREGATE leaves errors out with option 2, 3, 6 or 7. VLOOKUP and HLOOKUP give the asked column for a value above the last one, take the last of equal keys for the closest match and do not tell capitals apart.
A total whose range has its own cell in it (`=SUM(A:A)` at the bottom of column A) goes on leaving out that cell, where Excel warns and shows 0: sheets made here may have such totals.
Measured: 220 public workbooks with Excel's own values. In the 171 without links to other workbooks no right answer was lost. In the 49 others 543 cells that were right by luck (the cell that cannot be read was 0) now show #REF!, and 299 now match Excel.
Alternatives: keep the number and mark the cell; `#CIRCULAR!` for a total with its own cell in it.
Compat: Nothing stored changes. Until everyone has this version, a cell can look different in 1.1.19.
Rollback: Revert the PR.

## 2026-12-30 - The name of a seeder stays on the device that gave it
Tier: T2 (a new field in the device's own records). Approved by Tim 2026-12-30.
Decision: A device's record of a seeder it is paired with (localDb `seeders:<key>`) gets a `name` of up to 40 characters, shown in place of its key. It is sent to nobody, also not to the person's other devices: each device is paired by itself and has its own list. New ones are called "Seeder", "Seeder 2" and so on, the one on the same computer "Seeder on this computer"; those paired by an older version get their name the first time the list is read, the oldest first. In Share, someone else's seeder is named after the person who added it.
Alternatives: the same name on all of a person's devices, through `own-devices` and the keyring.
Compat: Older versions ignore the field.
Rollback: Revert the PR. The leftover name does no harm.

## 2026-12-30 - The spelling lists are part of the app, and a print page loads nothing
Tier: T1. Approved by Tim 2026-12-30.
Decision: `scripts/spelling-lists.js` takes every language's list from the Electron release the app is built with, and `desktop/spellcheck.js` copies the person's into Electron's `Dictionaries` folder before Electron looks for it. The address Electron would fetch from is replaced by one that never answers. Same as PearNote, without its Windows part, which PearOffice's own menu does not need. A Mac checks spelling itself.
Every page for a PDF or the printer goes through `src/ui/printPage.js`, which gives it a policy to load nothing: its pictures and fonts are inside it. A sheet's page takes only known colours, alignments and borders.
The Electron program cannot be started as plain Node or with a debugger (`desktop/build/afterPack.js`, as in PearCal), and the Mac's View menu has no developer tools.
Alternatives: only the 34 common languages (25 MB instead of 31, but Greek, Hebrew, Korean, Hindi and others would lose their check on Linux); naming Google on the privacy page.
Consequence: a download is about 31 MB larger, an installed app 104 MB. The lists change with Electron; the smoke part `spelling` fails when a language has none.
Compat: No change to files.
Rollback: Revert the PR.

## 2026-12-30 - Formulas stop after a number of steps
Tier: T1. Approved by Tim 2026-12-30.
Context: All files share one engine, and one formula could keep it busy for minutes.
Decision: The engine counts steps while it works out formulas and stops at 25 million for one formula, 500 million for a file and 1,000,000 characters for a text (`src/sheet/formula/limits.js`). Steps and not seconds, so that a slow and a fast device stop the same formulas. The work of a function that depends on a number in it is counted before it starts (`costs.js`). A stopped formula shows `#LIMIT!`, and so does one that reads it, since IFERROR or SUM over it would give a wrong value. Brackets go 64 levels deep, as in Excel, and a chain of cells may have any length: the depth used to depend on how much room the program had on the device. Ranges that several formulas read are kept with an index (`kept.js`), and a formula that can only give one value (`oneValue.js`) is no longer worked out to see whether it fills an empty cell. That also fixes a total next to a spill, which showed 0 and turned the spill into `#CIRCULAR!`.
COUNTIF, SUMIF and the others match `*`, `?` and `~` and ignore case, as in Excel (`criteria.js`, `wildcard.js`). INDEX reads the tab its range is on; it used to read the formula's own tab.
On the desktop, an engine that gives no answer for 60 s is started again and the file it was working on stays closed, with a card that says so (`desktop/engine.js`, `src/ui/StuckFile.jsx`).
Measured: 85 workbooks from a company (up to 176,000 formulas) and a public valuation model. All but three versions of one workbook stay below the limits; the highest are 245 million steps for a file and 260,000 for a formula. Those three did not finish before either.
Alternatives: a time limit (two people could see different values in one cell); a separate process for each file (more memory, and phones cannot).
Compat: Nothing stored changes. Until everyone has this version, a cell can look different in 1.1.19.
Rollback: Revert the PR.

## 2026-12-30 - Invite links people can tap, and a word about earlier versions
Tier: T2 (link format). Approved by Tim 2026-12-30.
Decision: Besides `pearoffice://join?<fields>` the app reads `https://peerloomllc.com/office/join#<fields>` (`src/shared/invite.js`), pasted, scanned or tapped (an Android App Link and an iOS Universal Link). The fields sit after the `#`, which a browser does not send to the website. The page there has a button that opens `pearoffice://join?<fields>`, which every version reads. This version still makes the old form, and the next one makes the new form, so that people have a version that reads it by then. Join with a link takes the whole message a link came in, and phones get a Send button (the phone's share screen). Share says that newcomers can see earlier versions and links to Tidy up. A move to fresh keys starts the new file without deleted content that undo still held (`sheetModel.dropDeleted`).
Alternatives: a copy without history (two files whose changes do not reach each other); sending the new form right away (1.1.19 does not read it).
Compat: Old links work as before. No change to ops.
Rollback: Revert the PR. The page can stay.

## 2026-12-30 - Someone is listed in a file before they get its key
Tier: T3 (invites and keys), as in PearNote. Approved by Tim 2026-12-30. Amends section 5 of the wire protocol.
Decision: A request to join carries the signed claim and device proof, and names the connection it goes out on, signed by the person who asks. A device of the owner appends `member`, `admit` and `inviteCancel`, checks that its own copy of the file lists the person, and then sends the key (`letIn` in `src/worklet/join.js`), one request at a time per invite. Editors' and viewers' devices do not let people in any more. `member` does not depend on the invite, so when two of the owner's devices used one while apart, both people are listed. An invite's end date is stored as a negative number (`inviteEnds`), which versions up to 1.1.19 read as expired, so this holds for new links from the owner's update on. A file that moved answers nobody on its old links.
Alternatives: editors let people in too (the owner's devices would learn of them later); leaving the links as they were (each member's update would be needed first).
Compat: No new ops or stored fields. The request's new fields are ignored by older versions. A request without a claim (1.1.19 and older) is answered for one release: the owner's device lists the person first and adds their device when their claim comes (`letInOld`). After that release it is refused with what to update. The owner's own devices with 1.1.19 list new links as expired and do not let anyone in.
Consequences: a newcomer waits until a device of the owner is online, and the screens say so.
Rollback: Revert the PR. People already let in stay. Open links made since then count as expired and have to be made again.

## 2026-12-30 - Linking a device asks first and shows the same number on both
Tier: T3 (pairing between devices), as in PearPetal, PearList, PearCare and PearNote.
Context: The device with the files answered a device link by itself. Nobody was asked, and it did not show which device had joined.
Decision: The device with the files asks "Link this device?" with the other device's name, and hands nothing over before the person chooses Link. Both devices show the same six digits, made from the link's secret, both devices' keys and a random value the asking device picks. Cancel there closes the link for good; Cancel on the new device leaves it open. One device at a time. The new device asks once too, before it looks for the other one, since a link can come from someone else. Links carry `v=2` and the channel is `pearoffice/link/2`.
Alternatives: `@peerloom/device-link`, which PearOffice does not use (2026-10-03).
Compat: Both devices need this version to link. An older one is told to update. Devices that are linked already, files, the recovery phrase and seeders do not change.
Rollback: Revert the PR.

## 2026-12-29 - Removing someone does not wait for missing pictures
Tier: T2
Context: Moving a file to fresh keys waited for every picture and font to be on the owner's device.
Decision: A removal looks for everything missing for 20 s together, then goes ahead. The new copy keeps each missing picture's place, hash and description, with the reference stored as `gone:<old reference>`; nothing is fetched for those. The device that added a picture puts it back when it follows the move (`moves.js`, `carry`). The owner is told what is missing. A tidy-up, a template and a copy after a restore still refuse while something is missing, but skip what a removal already left out.
Alternatives: leaving the picture out of the text (its place and description are lost); asking the owner first (one more step before a removal, for the same result).
Compat: No version change. Older builds show the same "not available" box for a `gone:` reference and leave it as it is (checked with 1.1.19's code).
Rollback: Revert the PR. References already marked stay boxes until someone adds the picture again.

## 2026-12-29 - A copied data folder starts again, and stays out of backups
Tier: T3
Context: The storage refuses data that was copied to another phone or computer, so that two devices never write as one. PearOffice then only said it could not start.
Decision: A page explains it (`Copied.jsx`) with two buttons: start on this device, or restore from the recovery phrase. Both call `init` with `startOver`, which sets the copy aside in `store-copied` and never deletes it. The data folder is left out of iCloud Backup and of Android's direct phone-to-phone move, as it already was of Google's backup: a new phone is linked or restored.
Alternatives: using the copy after a check that the old device is gone (needs its own proposal; files that are only in the copy cannot be opened yet).
Compat: No change to ops, files or the seeder.
Rollback: Revert the PR. A folder already set aside stays where it is.

## 2026-12-29 - Only real writer keys are let in
Tier: T3 (joining a file)
Choice: an entry that lets a device write (someone joining, a member's new
device, a role change) counts only when the writer key it names is 64
characters of 0-9 and a-f. Any other is skipped, the same on every device.
Consequences: no new entries or fields, and valid entries apply as before.

## 2026-12-22 - A big file moves in several changes
Tier: T1
Context: A move to fresh keys (removing a person, a tidy-up, a copy after a restore) and a file made from a template send the whole file as one change, and `yOps` refuses one over ~11 MB of update (2026-12-05). A 200,000-formula import is 24 MB, so it could do none of these.
Decision: `fileOps` (`yOps.js`) sends a whole file as one change while it fits, else as pieces of 4 MB (`splitUpdate.js`): ordinary Yjs updates cut between structs and ordered so that each needs only the ones before it, the delete set in the last. The new copy is written without loading it, and the old one is let go once it has moved: on a phone with 2 GB (512 MB for the worklet) two loaded copies of a 160,000-cell sheet ran out of memory. While a move runs, the file list does not load files it finds and an open editor is not told to read the old file again. The pieces share `at` and `start`, and version history joins them into one start.
Alternatives: a lower import cap (does not help files that grow); replaying the old file's edits (brings back the history a tidy-up drops).
Compat: No change to ops or stored values. Older builds apply the pieces as normal edits; their version history shows one start per piece.
Rollback: Revert the PR. Files already moved stay as they are.

## 2026-12-22 - Your own fonts in documents, sheets and slides
Tier: T2
Context: A user asked to add TTF fonts, PDFs included (proposals/2026-12-22-custom-fonts.md, PR #362, all recommended answers).
Decision: A top-level `fonts` map, `<familyId>-<400|700|var>[i]` -> `{ family, weight, italic, ref, hash, size }`, the bytes in the file's picture cores. Text and cells carry `font:<familyId>`, drawn as the CSS family `po-<familyId>`, so a font's own name never reaches CSS. 5 MB a font file, 12 in a file. The worklet checks size, hash and table list before the UI loads a font. Restricted fonts (`fsType` 2) are refused. The first font moves a document to version 9, a sheet or deck to 2. PDFs and print embed the fonts used; .docx, .odt, .xlsx, .ods, .pptx and .odp get the name only. Added fonts are kept on the device (`myfonts:` and a local core) for other files. A printed page over 2 MB as a URL goes through a temporary file on desktop, since Chromium refuses longer ones.
Alternatives: name only, with each person installing the font; embedding in Word and PowerPoint files; ready-made fonts in the app; a list synced to linked devices.
Compat: Older builds open a file with fonts read-only, text in Sans. An older build that tidies up such a file or removes a person does not copy the fonts, so they must be added again. Files without fonts do not change.
Rollback: Revert the PR. Files with fonts then open read-only on that build.

## 2026-12-11 - Pre-admit linked devices as writers on file creation
Tier: T3
Context: Follows PR #336 (`proposals/2026-12-08-edit-access-via-seeder.md`). PR #336 let linked devices get edit access through a seeder without being online together, but still needed the creator device to come back online once to append `admit`. Proposal `proposals/2026-12-11-pre-admit-linked-devices.md` (PR #350, approved by Tim with Option B).
Decision: Derive each device's per-file Ed25519 writer keypair deterministically from `(identitySeed, deviceKey, sheetId)` using keyed BLAKE2b (`"pearoffice/writer-key/1"`) and compute its Hypercore v1 manifest key via `Hypercore.key`. Add an optional `writerKeyPair` hook and persisted `derivedWriter: true` flag to `@peerloom/core` (`peerloom-core` PR #30), passing the persisted `deviceKey` from `swarmIdentity`. Track active linked device keys in `keyring.devices` (capped at 32, filtered against `removedDevices`) and local `deviceKnown:` records, and append standard `admit` ops (`{ indexer: true }`, Option B) for all active linked devices in `foundingOps` on file creation and key rotation (`move`).
Alternatives: Option A (`preAdmit` op with `{ indexer: false }` so the creator keeps quorum 1 alone while offline, but requires a wire/version bump so older builds do not fork consensus); leaving PR #336's two-step seeder flow as the only path.
Compat: Older builds replay the standard `admit` ops identically and ignore `keyring.devices`. Legacy files already in `localDb` lack `derivedWriter: true` and keep using Corestore's default `local` core across upgrades. Devices linked after a file was created still use PR #336's keyring `admits` flow.
Rollback: Revert PR #351 and `peerloom-core` PR #30; pre-admitted devices remain valid writers and devices without `derivedWriter` fall back to PR #336 re-admission.

## 2026-12-08 - Columns in documents
Tier: T2
Context: Tim asked for columns in documents (proposals/2026-12-08-document-columns.md, PR #342, all recommended answers).
Decision: A top-level `columns` node (`count` 2 or 3, `line`) holding ordinary blocks, never inside a list, table, quote or other columns and with no page break inside (the document's content is `(block | columns)+`). Newspaper flow, balanced: CSS columns in the editor, PDF and printing (kept whole on a page in print), a continuous section with `w:cols` in .docx and a `text:section` with `style:columns` in .odt, both ways; Word's sections are marked in document.xml before mammoth. Phones under 600 px show one column with a label. The first columns block moves a document to schema version 8 (`doc:useColumns`, and `doc:import`).
Alternatives: side-by-side boxes (no flow; a borderless table covers it), up to four columns with set widths, a column break (needs unbalanced columns and fixed pages).
Compat: Older builds open a version 8 document read-only with "made with a newer version". Nothing changes for documents without columns.
Rollback: Revert the PR. Version 8 documents then open read-only on that build.

## 2026-12-08 - Linked devices ask for edit access through the keyring
Tier: T2
Context: pearoffice #334. Since PR #316 a file reaches your other devices through the seeder, but a device only becomes a writer when an owner or editor device hears its proof on the join channel, so a phone that got a file while the laptop was off stayed read only (proposals/2026-12-08-edit-access-via-seeder.md).
Decision: The keyring gains `admits` (`<sheetId>:<writerKey>` -> `{ at, proof }` or a done mark). A device you are a member on but not yet known in puts its device proof there; any of your devices that can edit the file appends `admit` through `join.admitDevice`, the same checks as `takeDevice`. Whichever device sees `device/<writerKey>` marks the request done. Live requests lapse after 30 days, go with their file and are capped at 200.
Alternatives: add your linked devices as writers when a file is made (instant, but needs per-file writer keys derived from the identity seed: T3, kept as a follow-up, and it misses devices linked later); do nothing (the workaround is opening both devices once per file).
Compat: Older builds ignore `admits` and drop it when writing the keyring; a waiting newer device puts its request back on its next write. No change to ops, files or the seeder.
Rollback: Revert PR #336. Devices already admitted stay writers.

## 2026-12-05 - Changes too big for one block are refused and skipped
Tier: T1
Context: The apply step (`sheetWire.js`) stores a split update's joined base64 as one view record. Over Hypercore's 15 MB block limit the put throws, uncaught, and the worklet aborts. `yOps` allowed up to 64 parts (~24 MB), so any change between about 11 and 24 MB crashed the sender, and the parts stayed in its signed log for every member to apply (seen with a 13.7 MB import, fixed at the source in PR #332).
Decision: `yOps` refuses anything over `SEND_CHARS` (14 MiB of base64, ~11 MB of update) before it is appended, and `commit` drops this device's copy so it does not keep a change nobody else gets. The apply step skips a joined update over `JOINED_CHARS` (15 MiB less 64 KiB), deleting its parts and storing nothing. The skip depends only on the op, so every device on this build skips the same ones.
Alternatives: store the joined update as several records so changes up to 24 MB still work (a new view shape older builds cannot read: T2, not worth it for edits this size); only refuse on the sender (leaves devices on this build crashing on ops older builds already wrote).
Compat: No change to ops or stored values. Older builds still crash on an oversized op, as before; they could apply a joined update only in the 64 KiB just under the block limit that this build skips, so the two can disagree only on a change that size. Moves (removal, tidy-up) of a file whose whole state is over ~11 MB now fail with the message instead of crashing every member; the old file stays as it was, and this device keeps an unused, half-made new copy (as it already did over 24 MB).
Rollback: Revert `SEND_CHARS` and `JOINED_CHARS` in `yOps.js` and the skip in `sheetWire.js`.

## 2026-12-03 - Removing a linked device hides it and signs it out when online
Tier: T3
Context: A user reported that Settings > Devices only offered linking and renaming with no way to remove a device. Linked devices share one identity key, so true cryptographic cut-off requires rotating to a new identity and moving every file. Proposal proposals/2026-12-03-remove-linked-device.md (PR #310).
Decision: Add a Remove button beside other linked devices (not "This device") and move the lost-device warning directly under the Linked devices list. Removals are stored per deviceKey (`deviceRemoved:<deviceKey>` -> `{ at, removed }`), synced over `pearoffice/own-devices/1` (`removedDevices`) and backed up in the seeder keyring (no 30-day expiry for `removed: true`, capped at 200 entries). When a removed device hears its own key is removed, either directly from another device or from its seeder keyring, it stops syncing, clears its local files and identity-scoped records, generates a fresh identity, restarts and shows a one-time notice. Re-linking or restoring from the recovery phrase writes a newer `removed: false` record so stale removals on offline devices cannot kick it out later.
Alternatives: UI note only (leaves dead devices cluttering the list); full identity rotation and file moves for lost-device cut-off (larger scope, kept as a separate option if needed later); allowing "Unlink this device" (deferred to avoid accidental wipes of files not backed up elsewhere).
Compat: Older builds ignore `removedDevices` on `own-devices` and drop it when writing the keyring; newer devices restore it on their next keyring write. File format is unchanged.
Rollback: Hide the Remove button in DevicesPanel.jsx and stop acting on `removedDevices` in devices.js.

## 2026-12-01 - Pictures in a document snap into a grid
Tier: T2
Context: Tim asked for Windows 11 style snapping for pictures in documents:
drag toward a side for that half, a corner for that quarter, and a grid that
grows when full; then crop and zoom for each picture. Pictures were single
blocks with left, centre or right alignment. Proposal
proposals/2026-12-01-picture-snapping.md (PR #303).
Decision: a `pictureGroup` block of `image` nodes, each picture's place
(`col`, `row`, `colSpan`, `rowSpan`) and crop (`zoom` 100 to 400, `focusX`,
`focusY`, `fit`) on its own node, so two people moving different pictures
both keep their moves. Overlaps after concurrent moves are fixed at draw time
in document order (`normalize`), the same on every copy. Empty cells are
allowed and shown dashed while editing. Up to 6 by 6. Schema version 5 on
the first group; older builds open the document read-only. Crop is stored as
CSS terms (object-position and scale around the focus) so exports can cut
exactly what the screen shows.
Rejected: a binary split tree (like tiling window managers), since it cannot
hold the empty spaces Tim's "once the grid is full" implies; free positioning
with x/y offsets, which does not reflow on phones.
Compat: older builds keep working on documents without groups.
Rollback: revert; version 5 documents open read-only on that build.

## 2026-12-01 - An installed Windows copy can keep its data in a chosen folder
Tier: T2
Context: Tim asked for a portable install, a choice of install drive and nothing
written to AppData. The portable zip and the installer's folder choice (PR #297)
are T1; letting an installed copy keep its data elsewhere adds a saved setting
outside the data folder and moves a person's data, so it went through
proposals/2026-12-01-data-folder.md (PR #298).
Decision: one pointer file, %APPDATA%\pearoffice-desktop\data-location.json,
says where the data is (it has to sit somewhere fixed). A move runs at the next
start before anything opens the old folder: copy, check every file's size, then
remove the old files. Any failure goes back to the old folder. A chosen folder
missing at start is asked about and never replaced by an empty one, which would
mean a new identity. Windows only; the old folder is removed at once (Tim).
Consequences: going back to a build without this after a move shows an empty
PearOffice until the data is moved back; the release notes must say so. Built in
PR #299.

## 2026-10-26 - No on-device AI (QVAC) in PearOffice
Tier: T0
Context: a tester suggested QVAC. Uses considered: a formula from a sentence,
summarising or rewriting a document, a photo of a table into a sheet. PearList
shipped a QVAC small model and removed it (pearlist/DECISIONS.md, PRs #98 and
#99): 37% of items placed correctly, 4 to 6.5 s per item, a 0.8 GB download and
about 2 GB resident, too much for a 3 GB iPhone; on iOS it could not start for
five weeks and nobody noticed.
Choice: Tim chose not to add it. The TODO item is removed.
Consequences: revisit only with new measurements of a model that is fast and
right enough on the phones we support. A wrong formula or summary costs more
than doing it by hand.

## 2026-10-14 - Releases stop carrying the Linux seeder download
Tier: T1
Context: the earlier 2026-10-14 entry (below) kept building the Linux seeder download
each release so 1.0.0 and 1.1.0 installs could update to PeerLoom Seeder.
The migrating download had not been published yet (1.1.0's was built before
it).
Choice: Tim chose to drop it. `release.sh` has no step 5c and no
`--skip-seeder`.
Alternatives: build it every release without asking; or ship it once in
1.1.1 and drop it after.
Consequences: a 1.0.0 or 1.1.0 seeder download install sees "PearOffice
seeder X is out" but `pearoffice-seeder update` finds no file for it, so it
stays on the old seeder until moved to PeerLoom Seeder by hand.
`npm run dist:seeder` and `seeder-dist/` stay in the repo, unused by releases.

## 2026-10-14 - The seeder packages retire into PeerLoom Seeder
Tier: T2
Context: PeerLoom Seeder 1.0.0 is released and serves every app (suite
proposals/2026-10-12-peerloom-seeder-product.md, section 6 and the 2026-10-13
decision). PearOffice's seeder runs the same code on the same data layout.
Choice: each package gets one last release that runs PeerLoom Seeder on its
existing data. Umbrel: the community store entry 1.0.1 points at the
peerloom-seeder image (store #32). StartOS: 1.1.1:0 runs the peerloom-seeder
image on the same volume. Linux: the download carries the published PeerLoom
Seeder build in seeder/peerloom-seeder behind a launcher that sets the old
data folder; the older launcher's `update` installs it, since it moves bare,
seeder/ and the launcher (bare and seeder/seeder.bundle are links into the
copy). release.sh no longer builds the Umbrel image or the .s9pk and bump.js
no longer touches the StartOS package; the Linux download is still built each
release so older installs find it as the latest.
Alternatives: leave the packages running PearOffice's copy, which would need
releases of its own; or remove them, which strands installs with no updates.
Consequences: checked that a folder made and paired by pearoffice-seeder
1.0.0 (Umbrel image) opens under peerloom-seeder 1.0.0 with the same key and
device; that the 1.0.0 Linux download updates itself to the new one and
comes up with the same key (`npm run dist:seeder`); and on the Start9, where
0.1.0 migrated to 1.1.1 with the same seeder key. The official Umbrel
submission #6172 was closed for PeerLoom Seeder's #6199.

## 2026-10-12 - The seeder becomes the suite's shared seeder
Tier: T2
Context: one seeder for every PeerLoom app (suite
proposals/2026-10-12-generic-seeder.md, approved by Tim). PearOffice's seeder
was the only one that never needed to know its app, so it is the start.
Choice: the seeder and the device side's pairing and requests move to
`@peerloom/seeder` (../peerloom-seeder), copied into src/seeder/vendor by
scripts/vendor-peerloom-seeder.js. A copy, not a `file:` dependency: with the
dependency the bundles carried a second copy of about 97 modules, native
addons included, and the hypercore patches no longer reached the seeder.
PearOffice keeps its names: seeders show `pearoffice://` links, requests go
out under `pearoffice/seeder/1`, the state folder stays `pearoffice-state`.
The shared seeder answers both names, so older PearOffice versions keep
working with it. The app now also reads `peerloom://seeder` links, and sends
"PearOffice" as its label when pairing.
Alternatives: keep PearOffice's own copy and start the shared seeder fresh,
which would be a fourth seeder to keep in step.
Consequences: a seeder set up by 0.1.x keeps its key, devices and files
(checked by starting the old seeder, pairing and storing, then the new one on
the same folder). Two reasons the seeder gives changed wording ("This seeder
does not hold that", "This device does not back that up here"). The shared
seeder adds a storage limit per device, off unless set.

## 2026-10-08 - The desktop data folder stays pearoffice-desktop
Tier: T1
Context: the release review asked whether to rename the folder before the
first release. Electron names it after `desktop/package.json`'s `name`:
`~/.config/pearoffice-desktop`, `~/Library/Application
Support/pearoffice-desktop` and `%APPDATA%\pearoffice-desktop`, with the
files in `data/` under it.
Choice: keep it.
Alternatives: `PearOffice`, which would leave copies installed so far
looking empty unless the old folder were moved on first launch.
Consequences: matches PearGuard, PearTune and PearCinema. Renaming the
`name` later moves everyone's files, so it stays as it is.

## 2026-10-08 - PearOffice uses the PeerLoom blind relay
Tier: T3
Context: a StartOS seeder cannot be reached from the home network, while
the other apps' seeders on the same Start9 can, because they fall back to
the suite's blind relay (proposals/2026-10-08-blind-relay.md).
Choice: the shared relay key, direct first: members' Hyperswarm through
`relayThrough` as a function, and seeder dials through a wrapper that adds
the relay for a seeder only after a holepunch failure to it. A "Connect
anywhere" switch in Settings, on by default. The seeder sets no relay.
Alternatives: no relay (StartOS seeders work only away from home); a port
forward on StartOS (PearTune measured it does not fix the punch).
Consequences: PeerLoom's relay sees which two keys talk and how many bytes
for connections that cannot go direct; it never sees a file or a key. A
StartOS seeder can ship with the first release.

## 2026-10-08 - The phrase brings files back from seeders only
Tier: T3
Context: after phrase recovery shipped, the option of a restore with no
seeder, from the devices of people you share files with.
Choice: no. Tim: "We only want files retrievable from seeders." A restore
gets files from your seeders, or from another of your own devices that is
on; co-members' devices never hand out file keys on proof of the phrase.
Alternatives: co-members keep your sealed keyring; co-members let a device
that proves your identity back into shared files and send it the keys.
Consequences: without a seeder or another device, the owner of each shared
file invites you again and files only you were in are lost. A leaked
phrase reaches only what your seeders hold.

## 2026-10-07 - Your devices tell each other about their files
Tier: T3
Context: linking sent the file list once, so a file made later on one
device never reached the person's other devices
(proposals/2026-10-07-own-devices-files.md).
Choice: every device joins a topic that is a keyed BLAKE2b of the identity
seed and opens `pearoffice/own-devices/1` on each connection, its channel id
a hash of the topic. Hellos are signed by the identity over both devices'
swarm keys and the time, and only a hello from this device's own identity,
for the connection's key and within 10 minutes, is accepted. Then each side
sends its file list (keys included, frozen copies and pending joins left
out) and a `file` message for each file it creates, joins or follows to new
keys. A device opens what it does not have the way a linked device does
after restarting, and is admitted as the same person.
Alternatives: sending new files only through the linking welcome (today's
gap); syncing through a private per-person file; pushing removals to every
device too (left for later).
Consequences: a lost device that still holds the identity also gets files
made after it was lost. A file removed on a device stays away, and so does
its copy after a tidy-up while the sender still has the old copy's record.
Older builds never join the topic, so a mixed pair behaves as before.

## 2026-10-07 - The recovery phrase is 12 words
Tier: T3
Context: 24 words was the 32-byte identity seed written out; Tim asked for
12 ("This isn't a bitcoin wallet").
Choice: a 16-byte random root as 12 BIP39 words (128 bits, 4-bit
checksum); the identity seed is BLAKE2b keyed with `pearoffice/identity/1`
over the root. The root is `phrase:root` in localDb, made on first start
through @peerloom/core's new `newIdentity` hook (peerloom-core PR #21), and
sent to a linked device in place of the seed. 24-word phrases are refused.
Alternatives: keep 24; 12 for new identities while 24 still restores.
Consequences: identities from before have no phrase and cannot link a new
device; test devices start fresh. Nothing was released, so no user is
affected. 128 bits cannot be guessed.

## 2026-10-07 - The recovery phrase brings files back
Tier: T3
Context: the phrase restored the identity only, so files you own were lost
with every device (proposals/2026-10-07-phrase-recovers-files.md).
Choice: an encrypted keyring of file keys, derived from the identity seed,
kept by your seeders and found on a topic only the phrase can derive; on
by default with a seeder; a device proving the keyring's sign key counts
as paired; files nobody else can admit you to come back as a copy you own
with the same title.
Alternatives: no recovery of files; a switch, off by default; re-pairing
every seeder by hand after a restore; titling copies "(recovered)".
Consequences: a leaked phrase now reveals every file your seeders hold;
seeders need an update to keep keyrings; the seeder stays blind.

## 2026-10-06 - Slides: optional element fields and a chart element
Tier: T2
Context: .pptx import lost see-through fills, custom shapes, text anchoring,
crops, arrowheads, SmartArt and charts (proposals/2026-10-06-slides-followups.md).
Choice: optional fields on elements (`fillOpacity`, `lineOpacity`, `anchor`,
`wrap`, `crop`, `head`, `tail`), a `custom` shape with checked SVG `path`
data in a 1000 x 1000 box, SmartArt from its saved drawing, and a `chart`
element drawn with the sheet's chart code that keeps the data.
Alternatives: dropping these on import; charts as pictures only; leaving
charts out.
Consequences: older builds draw these plainly (opaque, top, uncropped,
boxes) and skip charts; `meta.version` stays 1.

## 2026-10-06 - Slides: DOM slides with position keys
Tier: T2
Context: PearOffice's third file kind (proposals/2026-10-06-slides.md,
notes/2026-10-06-impress-parity.md).
Choice: a `slides` kind drawn as DOM with CSS transforms and TipTap in each
text box; slides and objects ordered by fractional index keys; pictures in
the existing per-writer picture cores; .pptx export (pptxgenjs) and import
of text, shapes, pictures and layout; 4 themes; phones present and edit
notes, text and order.
Alternatives: a canvas renderer (Konva, Fabric); a Y.Array order with
duplicate clean-up; shallower or no .pptx import; 1 or 8 themes; full
editing or present-only on phones.
Consequences: pictures.js and moves.js must find picture references in
slides as well as documents.

## 2026-10-06 - Pictures in documents live beside the document
Tier: T3
Context: pictures were deferred from Documents v1
(proposals/2026-10-06-document-images.md).
Choice: a picture core per writer per file, encrypted with the file's key
and backed up by the seeder; the document holds references and hashes.
Pictures are shrunk in the app to at most 1 MB; every member device fetches
all of them; Markdown export embeds them.
Alternatives: bytes inside the Yjs document (about 3.5x the storage, kept
until a tidy-up, held twice in phone memory); 500 KB limit; phones fetching
pictures only when viewed.
Consequences: a new core to replicate, register with the seeder and carry on
moves; a spike checks encryption with the file key and seeder behaviour
first.

## 2026-10-06 - File types keep plain names
Tier: T0
Context: whether sheets, documents and slides get names of our own to stand
apart from Microsoft and Google.
Choice: Spreadsheet, Document and Slides.
Alternatives: pear-themed names.
Consequences: none on the wire; the PearOffice name and icon carry the brand.

## 2026-10-06 - Documents: TipTap on the same file machinery
Tier: T2
Context: PearOffice's second file kind (proposals/2026-10-06-documents.md).
Choice: a `doc` kind whose Yjs doc holds `meta` and a `body` XmlFragment,
edited with TipTap and y-prosemirror; sharing, roles, seeders, moves and
deleting reused unchanged; presence gains a text cursor. Page-width layout;
no images in v1. Edits over 1 MB get split first, which also fixes big
sheets losing content on a move.
Alternatives: plain ProseMirror (more to build), Lexical (weaker Yjs
binding, Android WebView input issues); full-width notes layout; images in
v1.
Consequences: old builds refuse `f=doc` invites; the shared file methods
and file bar move out of the sheet code first.

## 2026-10-06 - Named PearOffice; one file shared at a time; rename first
Tier: T0 (product scope; the rename itself is T3, see its proposal)
Context: one app will hold sheets, documents and later slides, and nothing
has been released yet.
Choice: the public name is PearOffice and the internal ids use it too
(app ids, links, channels, signing purposes, folders, repo). Sharing stays
one file at a time. The rename goes before the first release
(proposals/2026-10-06-rename-to-pearoffice.md).
Alternatives: a neutral internal name with the brand picked later;
PearDesk, PearDocs; shared folders or workspaces. PearWorks, Pear Deck and
Pear Suite are taken.
Consequences: test devices need a reset or a migration; the public Umbrel
store entry has to be renamed or removed.

## 2026-10-05 - Presence: a members-only channel, nothing stored
Tier: T2
Context: show who has a sheet open and which cell they are on
(proposals/2026-10-05-presence.md).
Choice: a Protomux channel `pearsheet/presence/1` per sheet, open only
while both devices have the sheet on screen. Each side signs a hello with
its identity key for its own swarm key; the other checks the connection
key, the signature, the age and current membership before sending or
accepting anything. State lives in memory and drops after 60 s of silence.
Alternatives: Yjs awareness inside the sync (would reach the seeder's
relay path and the Autobase), presence ops in the log (stored forever).
Consequences: the seeder never sees presence; older builds see none. The
hide setting is mutual: with it off you see nobody either.

## 2026-10-05 - Histogram and waterfall .xlsx: as Excel writes them
Tier: T1
Context: PR #73's export, first opened in real Excel (Excel for the web).
Choice: Excel repaired the file and dropped both charts. They now go out
the way Excel itself writes them (test/fixtures/excel-histogram-waterfall.xlsx):
no `dir` on the data references, a chart style and colour part per chart,
and a text box as the fallback instead of a plain column chart. Checked in
Excel for the web: A (dir only) still failed, B (all three) worked, and
the code's own output worked.
Alternatives: keep the column-chart fallback (rejected - Excel refused that
version; LibreOffice reads the chartex part either way).
Consequences: programs that read neither format show the text box.

## 2026-10-05 - Shared compaction: a move that keeps everyone
Tier: T2
Context: proposals/2026-10-05-shared-compaction.md.
Choice: tidying up is the removal move with nobody removed; `move` gains
`reason: 'compact' | 'remove'`. After any move, each writer device sends
the new sheet what only its old copy holds, so offline edits are no longer
lost (they were, on removals). The owner's device tidies up by itself at
50,000 updates, never while an invite link is unused, and the owner has
"Tidy up this sheet". The frozen copy stays until every member has a device
in the new sheet (then a week) or 90 days; the seeder is asked to drop it
only then, since it caps drops at 30 days and keeps the earliest date.
Alternatives: a fresh Yjs document (rejected - offline edits could no longer
merge; the Yjs record is about 26 bytes per edit); manual only (rejected -
owners would not find it).
Consequences: at 50,000 edits a new device joins in 0.7 s instead of 19 s
and keeps 5 MB instead of 70 MB (`bench/RESULTS.md`). Undo history restarts
after a tidy-up. Older builds follow a tidy-up as a plain move.

## 2026-10-05 - No StartOS seeder for now
Tier: T1
Context: proposals/2026-10-05-start9-seeder.md.
Choice: hold the native StartOS 0.4 package (built in `start9/seeder/`).
On Tim's Start9 a desktop on the same LAN could not pair (stalled 180 s)
while the Pixel on cellular paired in about 1 s: StartOS 0.4 puts every
package behind a second NAT the SDK cannot turn off.
Alternatives: ship it for away-from-home use (rejected - a home server's
devices are mostly at home); have the seeder announce the box's LAN address
and a forwarded port, or a relay (both need their own proposal).
Consequences: Umbrel, the desktop app and the Linux download are the
always-on seeders.

## 2026-10-05 - Umbrel seeder: host networking and its own login
Tier: T1 (packaging), login as PearTune's approved design
Context: proposals/2026-10-05-umbrel-seeder.md.
Choice: the Umbrel app runs the seeder with `network_mode: host`. On Tim's
Umbrel a member could not pair through Docker's bridge (stalled 150 s);
with host networking it paired in 955 ms. Umbrel's app proxy cannot front
a host-networked app, so the dashboard uses `@peerloom/host/dashboard-auth`
with the app password umbrelOS shows (`deterministicPassword`).
Alternatives: bridge plus app proxy, as the PearCal and PearCircle seeders
(rejected - devices could not reach the seeder).
Consequences: the dashboard port (8761) is open on the Umbrel's LAN and
tailnet, behind the password.

## 2026-10-05 - Formula rules and icon sets in colour rules
Tier: T2
Context: proposals/2026-10-05-formula-rules-icon-sets.md.
Choice: two more kinds in `cf:<tabId>`. A formula rule's formula is stored
like a formula reference, written for the range's top-left cell and moved
for each cell; the worklet's formula engine works out the matches from the
merged values and sends them with the sheet view. Icon sets use Excel's
percent thresholds (67/33, or even splits for 4 and 5 icons).
Alternatives: editable thresholds (deferred).
Consequences: older builds show no colours or icons from these rules.

## 2026-10-05 - Radar, bubble, stock, histogram and waterfall charts
Tier: T2
Context: proposals/2026-10-05-more-chart-types.md.
Choice: five new values of a chart's shared `type`, plus `binWidth` and
`totals`. Each reads the chart's one data range (bubble: X then Y and size
per series; stock: label then Open, High, Low, Close). Histogram bins and
waterfall running totals are worked out on each device. In .xlsx, radar,
bubble and stock are classic chart parts; histogram and waterfall use
Excel's newer chart format with a plain column chart as the fallback.
Alternatives: plain column charts only in files (rejected - not real
histograms in Excel).
Consequences: older builds draw these as column charts.

## 2026-10-04 - Hiding, conditional formatting, validation, names, comments
Tier: T2
Context: the rest of the everyday gaps against Calc
(proposals/2026-10-04-sheet-tools.md).
Choice: each is a new shared map keyed by row and column ids
(`hidden:<tabId>`, `cf:<tabId>`, `valid:<tabId>`, `comments:<tabId>`) or,
for names, one `names` map per sheet. Conditional colours and validation
marks are worked out on each device from the merged values. SUBTOTAL
101-111 skips hidden rows but not filtered ones, because filters are
personal. Comments come from editors and the owner only.
Alternatives: per-person hiding (rejected - hiding is layout, as in
Excel); viewer comments (deferred - needs a membership change, T3);
formula rules for conditional formatting (deferred).
Consequences: older builds show hidden rows, no colours or comments, and
`#NAME?` for formulas that use names.

## 2026-10-04 - Freeze panes shared, filters each person's own
Tier: T2 (freeze); T1 (filters)
Context: proposals/2026-10-04-freeze-filter.md.
Choice: frozen rows and columns are stored per tab in `view:<tabId>` as the
last frozen row and column ids, seen by everyone and written to .xlsx.
Filters stay on the device that set them and hide rows only there.
Alternatives: shared filters as in Excel (rejected - one person filtering
would hide rows from others mid-edit); per-person freeze (rejected - the
header is part of the sheet's layout).
Consequences: .xlsx exports carry no filter.

## 2026-10-04 - More cell formats, merged cells, row heights
Tier: T2
Context: the everyday formatting gaps against Calc
(proposals/2026-10-04-cell-formats.md).
Choice: new per-attribute keys in `fmt` (align, valign, wrap, size, u, s,
font, four borders); merges in a root map `merges:<tabId>` keyed by the
top-left cell's ids, the earliest in reading order winning an overlap; row
heights in `heights:<tabId>`, with rows that hold wrapped or larger text
growing on each device without storing it. Styles go into .xlsx exports,
written after SheetJS like charts.
Alternatives: one style object per cell (rejected - concurrent changes to
different attributes would clash); stored auto heights (rejected - devices
measure text differently).
Consequences: older builds show plain, unmerged cells; a spill is blocked by
a merge.

## 2026-10-04 - Charts: shared descriptions drawn with ECharts
Tier: T2
Context: charts were the biggest gap against Calc
(proposals/2026-10-04-charts.md).
Choice: each tab has a `charts` Y.Map of chart descriptions (one key per
setting, data range stored with cell ids like a formula), drawn on every
device with ECharts as SVG. Charts float over the grid anchored to a cell.
.xlsx exports carry them as DrawingML chart parts PearSheet writes itself.
Alternatives: Chart.js (rejected - fewer types, no SVG, add-ons for labels);
charts as images (rejected - would not follow the data); a chart per tab
(rejected - charts belong next to their data).
Consequences: about 620 KB more interface code. Older builds show no charts.
Charts in imported .xlsx files are not read.

## 2026-10-04 - Single-value functions run per value over a range
Tier: T2
Context: =UPPER(A1:A3) and =IF(A1:A3>1, ...) should fill three cells as in
Excel 365 (proposals/2026-10-04-functions-over-ranges.md).
Choice: `src/shared/formula/lift.js` lists each function's single-value
argument positions, built from the catalog's argument names with hand
corrections; the parser's function call runs the function once per
position when a block arrives there. Checked against LibreOffice for every
function in the corpus.
Alternatives: per-function wrappers (rejected - 280 functions); lifting
every argument (rejected - SUM and lookups would break).
Consequences: formulas giving a range where one value goes now spill.
Database functions are left out. Excel's `@` (implicit intersection) is not
supported.

## 2026-10-04 - A2# is ANCHORARRAY, rewritten before parsing
Tier: T2
Context: "the whole spill from A2" (proposals/2026-10-04-spill-reference.md).
Choice: `ref#` is rewritten to Excel's ANCHORARRAY(ref) before a formula is
parsed. ANCHORARRAY returns a reference to the block, as OFFSET does. Stored
formulas keep `#` as typed; .xlsx uses `_xlfn.ANCHORARRAY`.
Alternatives: a `#` token in the vendored parser's grammar (rejected - a
bigger change to code we keep in step with upstream, for the same result).
Consequences: older builds show #ERROR! in cells using `#`. LibreOffice 26.2
does not read ANCHORARRAY from .xlsx, so those corpus cases use Excel values.

## 2026-10-04 - Formulas spill, computed on every device
Tier: T2
Context: FILTER, SORT, UNIQUE and SEQUENCE fill a block of cells; the v1
wire protocol said no spill (proposals/2026-10-04-spilling-formulas.md).
Choice: every array result spills, as in Excel 365. Spilled values are
computed from the merged cells, never stored. A spill is blocked (`#SPILL!`)
by typed cells, by an earlier anchor's spill in reading order, by the tab's
edge or past 100,000 cells. Evaluation starts in reading order so cycles
resolve the same on every device.
Alternatives: store spilled values (rejected - two devices could store
different ones); spill only the new functions (rejected - unlike Excel).
Consequences: old builds show the first value and see spilled cells as
empty. The `A2#` operator is a follow-up.

## 2026-10-04 - Profile pictures live inside each sheet's encrypted log
Tier: T2
Context: profiles with avatars, as in the other suite apps
(proposals/2026-10-04-profiles-with-avatars.md).
Choice: a signed `avatar` op carries a 128 x 128 JPEG (16 KB cap) in each
sheet the person is in. Any writer may append a member's signed `name` or
`avatar` op, so viewers can change theirs by handing it to a writer.
Alternatives: a per-device Hyperblobs core with a reference on the member
record, as in PearList and PearPetal (rejected - not encrypted with the sheet
key and not held by the blind seeder, so a picture would only load while its
owner is online).
Consequences: one copy of each picture per sheet per change, about 5 to 10 KB.
Old builds skip the op and show no pictures, and keep a viewer's old name.

## 2026-10-03 - Desktop first, as an Electron app running the Bare worklet
Tier: T0 (product scope and build order)
Context: Tim asked to start with desktop, then mobile (Android first).
Choice: an Electron app for Linux, macOS and Windows. Electron starts the same
Bare worklet bundle the phones will run, and the renderer hosts the same web UI
the mobile WebView will load.
Alternatives: a helper program plus a browser tab (two pieces to install);
pure browser (needs a bridge server); Node inside Electron as in PearGuard
(rejected - a second copy of the P2P code for mobile).
Consequences: spikes ran on the desktop; the emulator run moves to the start of
the mobile phase.

## 2026-10-03 - .xlsx library = SheetJS CE from its CDN, pinned in the repo
Tier: T1
Context: v1 needs .xlsx import and export, not perfect round-trips.
Choice: SheetJS Community Edition 0.20.3 (Apache-2.0), tarball checked into the
repo with its checksum. Values and formulas only, no formatting in v1.
Alternatives: ExcelJS (MIT, writes styles, but does not run under Bare);
npm `xlsx` 0.18.5 (rejected - abandoned there, known advisories).
Consequences: formatting is lost on export. See `spikes/xlsx/RESULTS.md`.

## 2026-10-03 - Formula engine = vendored fast-formula-parser with fixes
Tier: T2
Context: every device must compute the same value for every cell. The spike
found that formulajs date functions follow the device timezone, and that
`Math.pow/sin/cos` and `**` differ in the last bits between V8 versions.
Choice: vendor fast-formula-parser (MIT) into the repo. Fill its stubbed
functions from @formulajs/formulajs (never its date functions). Replace `**`,
`Math.pow`, `Math.sin` and `Math.cos` with pure-JS fdlibm ports
(@stdlib, Apache-2.0) and lint against them. Replace `localeCompare` with a
fixed comparison. NOW, TODAY, RAND and RANDBETWEEN are device-local by design.
A golden-file corpus test runs under Node and Bare.
Alternatives: HyperFormula (GPL-3.0 or paid - rejected for licence, kept as
the fallback if paid); IronCalc (WebAssembly, blocked on iOS);
hot-formula-parser (wrong answers, timezone-dependent dates).
Consequences: we own and maintain the formula code. 50/50 on the spike corpus,
bit-identical across Node, Bare and four timezones. See
`spikes/formula/RESULTS.md`.

## 2026-10-03 - CRDT library = Yjs
Tier: T2
Context: merging must be deterministic whatever order edits arrive in, inside
an encrypted Autobase that a blind seeder can hold.
Choice: Yjs. Each Autobase entry carries one Yjs update; the view is every
update in log order, so the sheet is always rebuilt the same way.
Alternatives: Automerge (passed every check on desktop, but needs WebAssembly,
which jitless V8 on iOS does not have; also 5 MB and 4.5x larger updates).
Consequences: concurrent writes to one cell keep one value and drop the other,
with no record of the loser. Needs a small `node:crypto` shim under Bare. Not
yet run on an emulator or phone. See `spikes/crdt/RESULTS.md`.

## 2026-10-03 - PearSheet ships its own seeder
Tier: T2
Context: the suite-wide shared seeder proposal
(`/home/tim/peerloomllc/proposals/2026-07-21-shared-seeder.md`) is on hold.
Choice: PearSheet builds its own seeder and does not wait on that proposal.
Alternatives: wait for the shared seeder (rejected - no date, and it would block v1).
Consequences: a blind seeder runs no app engine, so it is a good first candidate
if the shared seeder proposal is revived.

## 2026-10-03 - The seeder is blind
Tier: T3
Context: with no server, a sheet only syncs while two collaborators are online
together. An always-on seeder fixes that.
Choice: the seeder stores and relays encrypted blocks only and never receives
the sheet's encryption key (holepunchto/blind-peer style).
Alternatives: a full-engine seeder that can read the data, as in PearCal and
PearCircle (rejected - sheets hold finances and other private data, and a
readable copy on a box breaks the pitch).
Consequences: the seeder cannot apply edits or evaluate formulas. Devices do all
merging and computing. The wire protocol must define what the seeder gets at
pairing and show it cannot decrypt.

## 2026-10-03 - Sheets first, docs later
Tier: T0 (product scope)
Context: a 2026-10-03 web search found partial P2P competitors for documents
(Anytype, Delta Chat editors, hobby projects) but no P2P spreadsheet with
formulas for regular users.
Choice: v1 is shared spreadsheets. Shared documents are phase 2 and absorb the
former PearNote idea.
Consequences: competitor list lives in `/home/tim/peerloomllc/APP-IDEAS.md`.

## 2026-10-03 - App name = PearSheet
Tier: T0 (branding, no wire effect)
Choice: PearSheet, kept from the APP-IDEAS placeholder. Repo
github.com/peerloomllc/pearsheet (private for now).

## 2026-10-06 - Sheets, docs and slides ship as one app
Tier: T0 (product scope)
Context: the suite could ship spreadsheets, documents and slides as one app or
as separate apps. Google splits them, but its account and Drive tie the apps
together. LibreOffice, Collabora, OnlyOffice and the Microsoft 365 mobile app
ship one app. In our apps the app itself holds pairing, the group, device keys
and the seeder.
Choice: one app. Documents (phase 2, absorbing PearNote) and any later slides
live inside it.
Consequences: one pairing, one seeder and one release pipeline. Separate apps
would have needed cross-app identity sharing first. Costs: one store listing
reaches fewer searches than three, and the name "PearSheet" only describes
spreadsheets, so it may need a broader name before documents ship.
