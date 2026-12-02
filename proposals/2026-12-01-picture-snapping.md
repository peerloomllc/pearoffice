# Snapping pictures into a layout

**Status:** draft for Tim, 2026-12-01. Mockup to try:
https://claude.ai/artifact/XkYEYxkjozX3fjaCYo9p6T

**Goal:** in a document, dragging pictures arranges them the way Windows
11 snaps windows. Drag a picture toward the left side and it takes the
left half; toward a corner and it takes that quarter. Once the grid is
full, another picture makes the grid bigger and the others shrink to make
room. Asked for by Tim 2026-12-01: today each picture sits on its own line
(left, centre or right), so two or more cannot be arranged nicely.

**Tier:** T2. A new block node in the document and a schema version bump
(5). No change to keys, crypto, membership or the wire format.

## What is stored

- A block node `pictureGroup` with attributes `cols` and `rows` (each 1 to
  6) and `height` (the group's height as a percentage of its width; null
  means automatic, each cell about 3:2).
- It holds `image` nodes only, the same picture node as today (ref, hash,
  w, h, alt, href). Inside a group each picture also has `col`, `row`,
  `colSpan` and `rowSpan`, and `fit` (`fill`, cropped to fill its space,
  or `whole`, the whole picture with bars). `width` and `align` are
  ignored inside a group.
- Cells no picture covers are empty spaces. They show as a dashed "Empty
  space" while editing and as nothing in print and exports.
- A group with one picture left turns back into a plain picture.

## Using it

- **Dragging a picture onto another picture, or onto a group,** shows
  the zones as soon as it is over them, with a green area and a label
  ("Left half", "Top right quarter"):
  - near a side of the group: that half;
  - near a corner: that quarter;
  - just outside the right or bottom edge (or left or top): a new
    column or row the full height or width; everything already there
    shrinks to make room;
  - on an empty space: fills it;
  - on another picture in the middle: the two swap places (a picture
    from outside the group takes its place, and the other one goes to
    its own line under the group).
- **Pictures in the way** give up the part that is covered and keep the
  rest. If what is left is not a rectangle, they keep the biggest
  rectangle and the rest becomes an empty space. A picture fully covered
  moves to the biggest empty space, or if there is none the grid grows a
  column (or a row once it is twice as wide as tall).
- **Dragging a picture out** of a group onto the text puts it on its own
  line there. Columns and rows left empty close up.
- **Pictures from outside** (a file dropped from the desktop, a paste, the
  picture button) join the group the same way when dropped on it; dropped
  on text, they go on their own line as today.
- **The picture menu** inside a group gains Fill space and Show whole
  picture, and Take out of the group. Alt text and links stay as today.
- **Height:** a handle on the group's bottom edge sets its height; double
  click goes back to automatic.
- **Phones:** the group shows as on the computer, scaled to the page.
  Arranging by long-press and drag works the same on Android and iPhone.
  On screens under 400 pixels wide the zones are only the four halves
  and new row, since quarters get too small to aim at.
- **Undo** (Ctrl+Z) undoes one whole drop.

## Two people at once

Each picture's place is its own attributes, so two people moving
different pictures both keep their moves. If they end up covering the
same cells, every copy of PearOffice fixes it the same way when it draws
the group: in document order, a later picture that overlaps an earlier
one moves to the biggest empty space or a new column. Nobody's picture
is lost.

## Version

Documents go to schema version 5 when the first group goes in, as
dropdowns moved them to 4. An older build opens a version 5 document
read-only with "made with a newer version of PearOffice". Documents
without groups stay at their version.

## Files

- .docx and .odt: a table with no borders, one picture per cell with
  merged cells for the ones that span, each picture scaled to its space
  (cropped where it is set to fill). Word and LibreOffice show the same
  arrangement.
- .md, .txt and .html: the pictures one after another, as today.
- PDF and printing: as on screen; a group never splits across pages, and
  one taller than a page is scaled down to fit.
- Import: a .docx table holding only pictures stays a table of pictures.
  Making those into groups is left for later.
- Copy and paste keeps groups between documents.
- Version history shows a moved picture as a change to the group.

## Verify

- Unit (`test/picture-group.test.js`): every drop rule on a grid
  (halves, quarters, edges, empty space, swap, fully covered picture,
  growing a column then a row, taking out and closing up, one picture
  left), the overlap fix giving the same result in any order, version 5
  on the first group, .docx/.odt export with merged cells.
- Smoke, a new `doc-picture-groups` part: drop three pictures into a
  group by halves and quarters, swap two, take one out, reopen.
- Two-peer test: two copies move different pictures at once and agree.
- Android emulator and the iPhone Simulator: long-press drag into a
  half.
- `npm run verify`.

## Rollback

Revert the PR. Version 5 documents then open read-only on that build, as
an older build would; nothing else changes.

## Open questions

1. A picture in a group fills its space and gets cropped, or shows whole
   with bars? Recommended: fill and crop, with Show whole picture in the
   menu, since cropped grids look tidier.
2. Phones: arranging by drag in the first version, or show groups on
   phones and arrange only on computers at first? Recommended: both
   together, since the drop rules are the same code.
3. Largest grid: 6 by 6 (36 pictures)? Recommended: yes; past that the
   pictures are too small to see on a page.
4. Gap between pictures: a fixed small gap, or a setting (none, small,
   large)? Recommended: fixed small gap now; a setting only if asked.
