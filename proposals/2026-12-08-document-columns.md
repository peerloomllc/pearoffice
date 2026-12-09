# Columns in documents

**Status:** approved. Answers chosen by Tim 2026-12-08 (PR #342), all the
recommended ones: newspaper columns, two or three of equal width with an
optional line, one column with a label on phones under 600 px, and no
column break in this change. Approved by Tim 2026-12-08.

Tim asked for a way to set text in columns in a document, the way Word,
LibreOffice and Google Docs do (Layout > Columns).

**Goal:** part of a document, or all of it, can be set in two or three
columns. The columns look the same in the editor, the PDF, printing, .docx
and .odt, and .docx and .odt files that use columns keep them on import.

**Tier:** T2. A new block node and a schema version bump. No change to
keys, crypto, membership or the wire format.

## How it works

- A block node `columns` with `count` (2 or 3) and `line` (a thin line
  between the columns, off by default). It holds ordinary blocks:
  paragraphs, headings, lists, checklists, quotes, tables, pictures,
  picture groups, chips and dropdowns. It sits at the top level only: no
  columns inside columns, tables or lists, and no page break inside it.
- Text flows from the bottom of one column to the top of the next, as in
  a newspaper, and the columns come out the same height (question 1). In
  the editor and the PDF this is CSS `column-count` with `column-fill:
  balance`, so the editor shows what the PDF will.
- A document set in columns all the way through is one `columns` block
  holding everything.

## Editing

- Desktop toolbar: a Columns menu with One, Two and Three, and Line
  between. Picking Two or Three puts the selected blocks (or the block
  the cursor is in) into a `columns` block; a selection already in one
  changes its count. One takes the blocks back out. The same menu is in
  More on phones.
- Typing, pasting, undo, comments, chips and presence work inside it as
  anywhere else; it is a plain container in the editor schema.
- Phones narrower than 600 px show a `columns` block as one column, with
  a small "2 columns" label at its top, since two columns of a phone's
  width are too narrow to edit. The file and its exports keep the
  columns (question 3).
- Documents go to schema version 8 with the first `columns` block. An
  older build opens a version 8 document read-only with "made with a
  newer version of PearOffice".

## Show page breaks

The page break view lays the document out as the PDF does, so a
`columns` block is measured with its columns. A block that ends a page
part way down gets its "Page N" line drawn before the block when it moves
whole to the next page, and at the block when it splits across pages, as
a long paragraph does today.

## Files

- **PDF and printing:** CSS columns, balanced, with the same gap
  (12.7 mm, Word's default) and line.
- **.docx:** a continuous section break before and after the block, the
  section carrying `w:cols w:num="2"` (or 3), `w:space` and `w:sep` for
  the line. Word balances the columns at a continuous break, which matches.
  On import, mammoth drops sections, so as with page breaks and comment
  anchors, a marker goes into document.xml before mammoth runs and each
  run of paragraphs in a multi-column section becomes a `columns` block.
  Unequal column widths come in as equal ones, and a Word column break
  (`w:br w:type="column"`) as a paragraph break (question 4).
- **.odt:** a `text:section` with a section style carrying
  `style:columns fo:column-count`, `fo:column-gap` and
  `style:column-sep`, both ways. LibreOffice balances section columns by
  default.
- **.md, .txt, .html:** the blocks one after another (.html with the CSS
  columns).
- Version history shows a block moved into or out of columns as a change.

## Verify

- Unit: version 8 on the first `columns` block; the schema refuses
  columns inside columns and page breaks inside columns; .docx and .odt
  export and import with Word and LibreOffice fixtures, and the exported
  files read back by LibreOffice in `scripts/check-doc-export.js`
  (column count and the text in each section).
- Smoke, added to `doc-layout`: Two columns from the toolbar on a
  selection, Three on the same block, Line between, One taking it back
  out, undo, the PDF's text in two columns (`pdftotext -layout`), Show
  page breaks with a columns block crossing a page, reopening.
- Android emulator: the Columns menu, the one-column phone view and its
  label.
- `npm run verify`.

## Rollback

Revert the PR. Version 8 documents then open read-only on that build.

## Questions

1. Newspaper columns, where text flows from one column into the next and
   the columns are balanced, or side-by-side boxes, where each column
   holds its own text and nothing flows between them? Recommended:
   newspaper columns. That is what Word, LibreOffice and Google Docs
   mean by columns, so .docx and .odt files keep them both ways.
   Side-by-side boxes are closer to a two-cell table without borders,
   which tables can already do.
2. How many columns: two and three, or up to four with widths you set?
   Recommended: two or three of equal width, with an optional line
   between. Four columns on a Letter page are about 4 cm wide, and custom
   widths add a panel few people would use.
3. On phones, show columns as they are or as one column with a label?
   Recommended: one column under 600 px wide. Two columns on a phone are
   about 18 characters wide, too narrow to read or edit. Tablets and
   desktops show the real columns.
4. A column break (start the next column here, Ctrl+Shift+Enter in Word)?
   Recommended: not in this change. Balanced columns cover the common
   case, and a forced break needs unbalanced columns, which the editor
   cannot show without fixed pages. Word column breaks come in as
   paragraph breaks.
