# Comments in documents

**Status:** approved by Tim 2026-12-04 (PR #322) with the recommended
answers: imported comments show the name from the file, editors and the
owner comment while viewers read, and .docx and .odt export real comments.

A Windows user: "have some way to view/add comments on a document. For
instance, when opening a .docx, I have to use LibreOffice to see the
comments others have left on the document." Today a document has no
comments at all, and .docx import drops them. Sheets have had comment
threads since proposals/2026-10-04-sheet-tools.md.

**Goal:** select text in a document, leave a comment on it, and have the
others reply, edit, delete their own and resolve, as in sheets. Comments
in a .docx or .odt come in on import and go out on export.

**Tier:** T2. A new mark, a new root map and a schema version bump. No
change to keys, crypto, membership or the wire format.

## What is stored

- A root map `comments` in the document's Yjs doc, the same shape as a
  sheet's `comments:<tabId>` without the cell: id -> `{ parent, author,
  text, at, edited, deleted }`, and `"<id>:resolved"` -> true for a
  resolved thread (its own key, so resolving never overwrites an edit made
  at the same time). Author is the member's key, shown with their profile
  name and picture. At most 2000 characters a comment, 1000 threads.
- An imported comment has `author: null` and `from: "<name in the file>"`
  (question 1).
- A mark `comment` with one attribute, `thread` (the first comment's id).
  Marks of this type may overlap, so two threads can cover the same words.
  Text typed inside a commented range joins it; text typed at its edges
  does not.

A thread whose text has all been deleted stays in the list as "The text
this was about was deleted", so its replies are not lost.

## Using it

- **Desktop:** select text, then Comment in the toolbar, the right-click
  menu or Ctrl+Alt+M (Word's key). Commented text has a yellow highlight,
  stronger for the selected thread. A panel on the right lists the open
  threads in the order they appear in the text; clicking one selects its
  text and clicking highlighted text opens its thread. Resolved threads
  are hidden behind "Show resolved".
- **Phones:** select text, then Comment in the toolbar. Tapping
  highlighted text opens the thread as a bottom sheet. The list of
  threads is in the More menu.
- In a thread: reply, edit or delete your own, resolve and reopen. The
  same rules as sheets: editors and the owner comment, viewers read
  (question 2).
- The More menu shows the number of open threads.

## Version

Documents go to schema version 7 when the first comment goes in, as
page breaks moved them to 6 (they shipped first). An older build opens
a version 7 document read-only with "made with a newer version of PearOffice".
Documents without comments stay at their version.

## Files

- **.docx import:** `word/comments.xml` and the `commentRangeStart` and
  `commentRangeEnd` anchors. mammoth ignores both, so before mammoth runs
  each anchor is swapped for a marker run, and after it the markers
  become the `comment` mark. Replies (`commentsExtended.xml`, Word's
  `paraIdParent`) become replies; resolved threads (`done="1"`) come in
  resolved. A comment whose anchors are missing is attached to the
  start of the document.
- **.odt import:** `office:annotation` and `office:annotation-end`, the
  same way through `odtToHtml`.
- **.docx and .odt export:** real comments with their author name, time
  and replies, so Word and LibreOffice show them (question 3). Resolved
  threads go out marked done in .docx; .odt has no resolved state, so
  they go out as plain comments.
- **.md, .txt, .html, PDF and printing:** no comments.
- Copy and paste inside the document keeps the highlight; pasted into
  another document the highlight is dropped, since the thread belongs to
  the document it came from.
- Templates: a file made from a template starts with no comments.
- Version history: adding, editing and resolving comments are not
  versions of the text, so they do not show there.

## Verify

- Unit: the comments map (limits, own-only edits and deletes, resolve
  beside an edit made at the same time, a deleted thread with replies),
  version 7 on the first comment, overlapping threads, .docx import of
  a Word file with a reply and a resolved thread (made by Word, kept as a
  fixture), .odt import from LibreOffice, and export read back by
  LibreOffice (`scripts/check-doc-export.js`).
- Smoke, a new `doc-comments` part: comment from the toolbar, reply,
  edit, resolve, Show resolved, two threads on the same words, a viewer
  unable to comment, the .docx round trip and reopening.
- Android emulator: commenting and opening a thread by tap.
- `npm run verify`.

## Rollback

Revert the PR. Version 7 documents then open read-only on that build, as
on an older one; nothing else changes.

## Questions

1. Imported comments: show the name from the file, such as "Alex, from
   the file", or a plain "Imported" as sheets do? Recommended: the name
   from the file. Knowing who said it is the point of reading them.
2. Who can comment: editors and the owner, viewers read only (as in
   sheets)? Or viewers too, so a document can be sent out for review
   without edit rights? Recommended: editors and the owner for now. A
   viewer cannot write to the file at all today, so letting viewers
   comment changes who can write, which is T3 and its own proposal.
3. Export comments to .docx and .odt as real comments? Recommended: yes.
