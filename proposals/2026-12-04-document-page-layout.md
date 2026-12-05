# Page breaks and formatting marks in documents

**Status:** approved by Tim 2026-12-04 (PR #323) with the recommended
answers: A4 or Letter per document (Letter by default on US devices), the
flowing page kept with page break lines drawn on it, and formatting marks
for paragraphs, line breaks, tabs and page breaks but not spaces.

A Windows user: "be more layout friendly. have a toggleable view that
shows where page breaks are going to be once exported, and let alt+enter
create a manual page break; this also presumes a layout view where you
can see invisible characters like page and paragraph breaks." Their
screenshot: the editor shows the logo, the address, a photo and the next
heading on the first page, while the exported PDF has only the logo and
the address on page 1 and the photo on page 2.

Why they differ: the editor draws a page of its own width and text size,
and PDF export (`toHtml` in `src/ui/doc/docFiles.js`) lays the document out
again on A4 with 20 mm margins at 11 pt. The two never agree on where a
page ends, and a document has no way to say "start a new page here".

**Goal:** a document can hold manual page breaks, a view shows where each
exported page will end, and another shows paragraph marks, line breaks
and page breaks.

**Tier:** T2. A new block node and a schema version bump. No change to
keys, crypto, membership or the wire format. The two views are this
device's own setting and change nothing in the file.

## Manual page breaks

- A block atom node `pageBreak`. Alt+Enter inserts one at the cursor (the
  user's ask), as does Ctrl+Enter (Word's key), Insert > Page break in the
  toolbar on desktop and phones, and "Page break" in the @ menu.
- In the editor it is a thin line across the page labelled "Page break".
  Backspace or Delete next to it removes it, like any other block.
- Documents go to schema version 6 with the first page break (they
  shipped before comments, which take 7). An older build opens a
  version 6 document read-only with "made with a newer version of PearOffice".

## Show page breaks (a toggle)

- More > View > Show page breaks, saved on this device. When it is on, a
  dashed line with "Page 2", "Page 3" and so on is drawn between blocks
  where the exported PDF will start a new page.
- Where those lines go: the document is laid out off screen with the same
  HTML, CSS and page size that PDF export uses (`toHtml`), page by page,
  and each page's first block is marked in the editor. This runs again
  half a second after typing stops. It matches the PDF for pictures,
  headings, tables and manual breaks. A long paragraph that the PDF
  splits across two pages gets its line drawn at that paragraph, since
  the editor wraps lines at a different width.
- The page itself stays as it is: the editor does not turn into fixed
  pages (question 2).

## Show formatting marks (a toggle)

- More > View > Show formatting marks, and Ctrl+Shift+8 (Word's key),
  saved on this device.
- Paragraph ends show ¶, line breaks (Shift+Enter) ↵, tabs →, and page
  breaks their line, all in a light grey that is never selected, copied
  or exported. Spaces are not marked (question 3).
- Drawn as ProseMirror decorations, so nothing is added to the document.

## Page size

Each document is A4 or Letter (More > Page size), stored in the document
(`meta.pageSize`) and used by PDF, printing, .docx, .odt and the page
break view. A document that has none uses the device's default: Letter
where the device is set to the US, A4 elsewhere (question 1).

## Files

- **PDF and printing:** `break-before: page` at each page break.
- **.docx:** a Word page break (`D.PageBreak`); imported Word page breaks
  (`w:br w:type="page"` and `pageBreakBefore`) become `pageBreak`. mammoth
  drops them, so they are swapped for a marker before it runs, as the
  comments proposal does for comment anchors.
- **.odt:** a paragraph with `fo:break-before="page"`; imported ones
  become `pageBreak`. LibreOffice's `text:soft-page-break` (where its own
  layout happened to break) stays ignored.
- **.md, .txt:** a blank line. **.html:** a `<div style="break-before:
  page">`.
- Version history shows an added or removed page break as a change.

## Verify

- Unit: version 6 on the first page break, .docx and .odt import and
  export of page breaks (Word and LibreOffice fixtures, and read back by
  LibreOffice in `scripts/check-doc-export.js`), the page break positions
  for a fixture document against the page count `pdfinfo` reports for its
  exported PDF.
- Smoke, a new `doc-layout` part: Alt+Enter and Ctrl+Enter, the toolbar
  item, Backspace removing one, Show page breaks with a picture pushed to
  page 2 (the user's case), Show formatting marks and its key, the marks
  absent from a copied selection and an export, the PDF page count.
- Android emulator: inserting from the toolbar, both toggles.
- `npm run verify`.

## Rollback

Revert the PR. Version 6 documents then open read-only on that build;
the toggles disappear.

## Questions

1. Page size: keep A4 only, or let each document choose A4 or Letter
   (stored in the document, used by PDF, printing, .docx and the page
   break view)? Recommended: a per-document choice, defaulting to Letter
   on devices set to the US and A4 elsewhere. Letter is what US users
   print on.
2. The editor's page: keep today's flowing page with page break lines
   drawn on it, or switch to separate fixed pages like Word's Print
   Layout? Recommended: keep the flowing page. Fixed pages need the
   editor to lay out text exactly as the PDF does, which is a much bigger
   change, and the lines already show where pages end.
3. Formatting marks for spaces too (a middle dot per space, as Word
   does)? Recommended: no, ¶, ↵, → and page breaks only. Dots between
   every word make a document hard to read on a phone.
