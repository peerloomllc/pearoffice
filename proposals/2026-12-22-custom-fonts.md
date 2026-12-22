# Your own fonts in documents, sheets and slides

**Status:** approved by Tim 2026-12-22 (PR #362), with all the recommended
answers.

A user asked to add TTF fonts to change how their writing looks, and for the
fonts to work in PDF and EPUB. Today the font menus offer Sans, Serif and Mono.

**Goal:** add a .ttf or .otf file from the font menu and use it in any
document, sheet or deck. Everyone in a shared file sees it, and it shows in
PDFs and printing.

**Tier:** T2. A new top-level map in all three file types, a new cell font
value and a schema version bump. Fonts are stored in the existing picture
cores, so there is no change to keys, crypto, membership or the seeder.

## How it works

- The font travels with the file. Its bytes go in this device's picture core
  for the file (`src/worklet/pictures.js`), encrypted with the file's key and
  backed up by the seeder like a picture.
- A new top-level Y.Map `fonts` holds one entry per font file:
  `<id>` -> `{ family, weight, italic, ref, hash, size }`. Regular, bold and
  italic files of one family show as one entry in the menu. A missing bold or
  italic is slanted or thickened by the browser.
- Text points at a family by a short id: the `fontFamily` mark in documents
  and slides, and `font` in a cell's format, take `font:<familyId>`. Each
  editor turns the id into a CSS name of its own (`po-<familyId>`), so the
  font's own name never goes into CSS.
- `refsIn` lists font references too, so downloads, tidy-ups, removing a
  person, templates and copies carry fonts. Sheets start using the picture
  store for this.
- The UI loads fonts with `FontFace` from the bytes. Until a font arrives, or
  if it cannot be loaded, the text shows in Sans. Sheets measure text on a
  canvas, so row heights are worked out again when a font arrives.

## Adding and removing

- The font menus get Add a font, on desktop and phones, for editors and the
  owner. It takes one or more .ttf or .otf files.
- Fonts you add are also kept on this device, so the menu offers them in your
  other files. Picking one there copies it into that file (question 1).
- Remove from this file is in the same menu. Text in that font goes to Sans.

## Limits and checks

- 5 MB a font file and 12 font files in a file (question 2). A picture
  reference stays limited to 2 MB.
- Any member can write any reference, so every device checks before loading a
  font: the size, the hash, the TTF or OTF signature and a well-formed table
  list. Font files are parsed by the system's own font code, which has had
  security bugs. The checks reduce that risk but do not remove it.
- A font whose licence flag (`OS/2 fsType`) says Restricted is refused with
  "This font's licence does not allow sharing it" (question 3).

## Saving and opening files

- **PDF and printing:** the fonts used go into the page as `data:` URLs. The
  desktop loads that page from one `data:` URL, so large fonts are tested
  first and the page goes through a temporary file if they do not fit.
- **.docx, .xlsx, .pptx, .odt, .ods, .odp:** the font's name is written but
  not the font itself. It shows where that font is installed (question 4).
  On import, a named font still becomes Sans, Serif or Mono.
- **.epub:** separate work that follows this one. It will embed the fonts.

## Older builds

The first font added moves a document to schema version 9, and a sheet or deck
to version 2. Older builds then open the file read-only with "made with a newer
version of PearOffice". Files with no added fonts do not change.

An owner on an older build can still tidy up the file or remove a person, and
that build does not know to copy the fonts. The text keeps its font id and
shows in Sans until the font is added again.

## Verify

- Unit: version bumps, limits, damaged and restricted fonts refused, `refsIn`,
  and fonts kept through a tidy-up, a template and a restored version.
- Two peers: a font added on one shows on the other, and from the seeder alone.
- Smoke on desktop: add, use and remove a font in each editor, then check the
  PDF's fonts with `pdffonts`, including a 5 MB one.
- Android emulator and iOS Simulator: add a font, reopen the file, save a PDF.
- `npm run verify`.

## Rollback

Revert the PR. Files with added fonts then open read-only on that build, with
the text in Sans.

## Questions

1. Should fonts you add be offered in your other files? Recommended: yes, on
   the device you added them on. Syncing the list to your linked devices can
   follow if people ask.
2. Is 5 MB a font enough? Recommended: yes. Most fonts are under 1 MB. Many
   Chinese, Japanese and Korean fonts are larger and would be refused.
3. Refuse fonts whose licence flag forbids embedding? Recommended: yes, since
   adding one sends a copy to everyone in the file.
4. Embed fonts in Word and PowerPoint files? Recommended: not in this change.
   Each format does it differently, and PDF covers sending a finished look.
5. Include some ready-made free fonts as well? Recommended: not in this
   change. It would help people who have no font files, but it makes the app
   larger and can be added later without changing files again.
