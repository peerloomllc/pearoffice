# Implicit intersection (`@`) and legacy Excel imports

**Status:** approved by Tim 2027-01-01.

**Goal:** support Excel's `@` operator and insert `@` on import for non-array `.xlsx` and `.xls` formulas that place a single-row or single-column reference or named range where one value is expected, so files like `=IF(DATES<=B1,1,2)` take the value in the same row instead of spilling or hitting the step limit.

**Tier:** T2. Nothing in the wire protocol or stored record format changes, and existing formulas without `@` keep spilling as in Excel 365. However, formulas rewritten or typed with `@` use syntax that 1.1.20 and older cannot parse (they show `#ERROR!` until updated).

## Context

In `proposals/2026-10-04-functions-over-ranges.md`, PearOffice adopted Excel 365 lifting: a formula such as `=IF(DATES<=B1,1,2)` evaluates across the whole column and spills. Older Excel files (2019 and earlier, plus `.xls`) relied on implicit intersection: when a formula cell is not an array formula, Excel takes the single cell from the same row (for a column range) or same column (for a row range).

When Excel 365 opens those older files, it shows `@` before those references (and stores `_xlfn.SINGLE(...)` when saving back in compatibility format). In PearOffice today:
- `src/sheet/formula/vendor/fast-formula-parser/grammar/lexing.js` already defines the `At` token (`/@/`), but `parsing.js` has `At` commented out.
- `src/sheet/xlsxMap.js` strips `_xlfn.` in `fromFile`, turning `_xlfn.SINGLE(x)` into unknown function `SINGLE(x)`.
- Three versions of one real workbook hit the formula step limit because `=IF(DATES<=B1,1,2)` reads and broadcasts an entire column instead of one cell.

SheetJS already marks array formulas with `cell.F` and Excel 365 dynamic arrays (`cm="1"`, `XLDAPR`) with `cell.D = true` in `workbookToTabs`.

## Scope

What changes:
- `src/sheet/formula/vendor/fast-formula-parser/grammar/parsing.js`: enable `At` in a unary `@` rule sitting between unary `+`/`-` and intersection/range, so `-@A1:A10`, `@A1:A10<=B1`, `@DATES` and `@(expr)` all parse with Excel precedence.
- `src/sheet/formula/vendor/fast-formula-parser/grammar/utils.js`: add `applyImplicit(value)` that resolves a reference to a single cell using the formula cell's `position` (`row`, `col`) without calling `onRange` for the whole column or row.
- `src/sheet/formula/oneValue.js`: accept `@` in `TOKEN` and treat `@expr` as returning one value (`one: true`), so single-value formulas with `@` are never probed for spilling.
- `src/sheet/xlsxMap.js`:
  - Map `_xlfn.SINGLE(expr)` to `@expr` (or `@(expr)` when `expr` is compound) in `fromFile` using balanced parentheses.
  - Map `@expr` back to `_xlfn.SINGLE(expr)` in `toFile` so Excel reads exported workbooks cleanly.
  - In `workbookToTabs`, for non-array formula cells (`!cell.F && !cell.D`), insert `@` before any multi-cell single-column or single-row reference or workbook-wide named range that sits in a scalar position (operator operand or `LIFT` single-value argument).
- `src/sheet/formula/index.js`: double-check `spillRefs` and `onCell` for `@A2#` and out-of-bounds row/col reads.
- Tests covering parser evaluation, step-limit avoidance, `oneValue.js`, `_xlfn.SINGLE` round-trip and legacy `.xlsx`/`.xls` import rewriting.
- `DECISIONS.md`: record this T2 decision and the PR #415 T3 decision.

What does not change:
- Formulas typed directly in PearOffice without `@` (like `=UPPER(A1:A3)` or `=IF(A1:A5>0,1,2)`) continue to spill as in Excel 365.
- Dynamic array (`cell.D`) and CSE array (`cell.F`) imports are not rewritten.
- Range-taking arguments (`SUM(A:A)`, `COUNTIF(DATES, B1)`, `VLOOKUP(E1, A:B, 2, FALSE)`, `XLOOKUP`'s search/return ranges) are not rewritten.
- `refs.js` already treats `@` as a valid preceding character (`BEFORE_OK`), so cell id storage keeps working without changes.
- `.ods` import is out of scope for this change.

## Design

### 1. Evaluating `@value` without scanning the whole column

`applyImplicit(value)` receives the unevaluated reference object (or array/scalar):

- **Single-cell ref** (`!ref.from`): read and return that cell (`onCell`).
- **Single-column ref** (`from.col === to.col`): let `r1 = from.row ?? 1`, `r2 = to.row ?? MAX_ROW`. If `pos.row >= r1 && pos.row <= r2`, read **only** `{ sheet: ref.sheet, row: pos.row, col: from.col }` via `onCell` (cross-sheet ranges use the formula cell's own `pos.row`, as in Excel). Otherwise return `#VALUE!`.
- **Single-row ref** (`from.row === to.row`): let `c1 = from.col ?? 1`, `c2 = to.col ?? MAX_COLUMN`. If `pos.col >= c1 && pos.col <= c2`, read **only** `{ sheet: ref.sheet, row: from.row, col: pos.col }` via `onCell`. Otherwise return `#VALUE!`.
- **2D ref** (multiple rows and multiple columns): return `#VALUE!`.
- **Calculated array** (no `ref`, e.g. `@(A1:A3*2)` or `@{1;2;3}`): return the top-left element (`[0][0]`), matching Excel 365.
- **Scalar or error**: return unchanged.

Because single-column and single-row refs call `onCell` once instead of `onRange`, evaluating `=IF(@DATES<=B1,1,2)` costs one cell lookup instead of reading and broadcasting an entire column.

### 2. Recognizing scalar positions on `.xlsx` and `.xls` import

In `workbookToTabs` (`src/sheet/xlsxMap.js`), build a lookup of workbook-wide named ranges from `wb.Workbook.Names` noting which ones resolve to a multi-cell single-column or single-row range (ignoring single-cell names and 2D names).

For each formula cell where `!cell.F && !cell.D`, scan the formula outside string literals with a small expression/call stack matching `LIFT` from `src/sheet/formula/lift.js` (plus `OLDER` aliases from `src/sheet/formula/older.js`):
- Inside a function call, a direct argument that is a range or name is **range-taking** unless its position is listed in `LIFT[name]` (for example `IF(arg0, arg1, arg2)`, `UPPER(arg0)`, `XLOOKUP`'s `arg0` only).
- Any operand of a unary (`+`, `-`, `%`) or binary (`=`, `<>`, `<`, `<=`, `>`, `>=`, `+`, `-`, `*`, `/`, `^`, `&`) operator is **scalar** (for example `DATES<=B1` inside `IF(...)`), except inside array-expecting functions such as `SUMPRODUCT` (see Open question 1).
- Do not add a second `@` if a reference already starts with `@` or came from `_xlfn.SINGLE(...)`.
- Do not add `@` inside `SUM`, `COUNT`, `COUNTIF`'s range arg, `SUMIF`'s range/sum_range args, `VLOOKUP`'s table arg, `INDEX`'s array arg, `ROWS`/`COLUMNS`, `ISREF`, etc.

### 3. Import/export of `_xlfn.SINGLE`

- `fromFile`: replace `_xlfn.SINGLE(...)` (case-insensitive) using balanced parentheses. Use `@inner` when `inner` is a single reference or name, otherwise `@(inner)`.
- `toFile`: replace `@ref` / `@name` / `@(inner)` outside strings with `_xlfn.SINGLE(inner)`.

## Compat

- Older PearOffice builds (1.1.20 and earlier) do not enable `At` in `parsing.js`, so they show `#ERROR!` for formulas containing `@` until updated.
- Existing files already stored in PearOffice are untouched.
- Dynamic-array `.xlsx` files from Excel 365 (`cm="1"`, `cell.D === true`) and CSE array formulas (`cell.F`) are untouched.

## Verify

- Unit tests:
  - `@A1:A5`, `@A:A`, `@$A:$A`, `@Sheet2!A:A`, `@1:1` and `@DATES` take the same-row or same-column cell and return `#VALUE!` outside the range or for a 2D range.
  - `-@A1:A5`, `@A1:A5<=B1`, `@(A1:A3*2)` and `@` on scalars/errors behave as in Excel.
  - `=IF(@DATES<=B1,1,2)` over a multi-thousand-row named column completes quickly without touching other rows or hitting `FORMULA_STEPS`.
  - `givesOneValue` returns `true` for `@DATES`, `@A:A`, `@A1:A9` and `@(A1:A3)`.
  - `fromFile` and `toFile` round-trip `_xlfn.SINGLE(DATES)` and `_xlfn.SINGLE(A1:A3*2)`.
  - `workbookToTabs` inserts `@` on non-array imports for `=IF(DATES<=B1,1,2)`, `=UPPER(A1:A5)` and `=A:A+1`, and leaves `=SUM(A:A)`, `=COUNTIF(DATES,B1)`, `=VLOOKUP(E1,A:B,2,FALSE)`, `cell.F` arrays and `cell.D` dynamic arrays unchanged.
  - Existing formula, function, lifted and spill golden files remain unchanged.
  - `npm run verify` wrapped in `systemd-run --user --scope -q -p MemoryMax=20G -p MemorySwapMax=0` (noting unrelated `test/vendor.test.js` drift if still present).

## Rollback

Revert the PR. Formulas already imported with `@` would show `#ERROR!` on the reverted build and would need to be re-imported or edited to drop `@`.

## Open questions

1. **Operators inside range-taking functions (like `=SUM(A:A*B:B)` or `=SUMPRODUCT((A:A="x")*B:B)`):** older Excel workbooks rarely write `A:A*B:B` without CSE (`cell.F`), and `SUMPRODUCT` specifically evaluates array expressions without CSE. Skip inserting `@` inside `SUMPRODUCT` (and confirm whether `AGGREGATE` options 14+ or any other array-expecting argument needs the same skip).
2. **Sheet-local named ranges:** `workbookToTabs` currently keeps workbook-wide names only (`n.Sheet === undefined || n.Sheet === null`). Should import rewriting ignore sheet-local names to match, or still recognize them?
3. **Where a single-cell name or 2D range is passed:** confirm single-cell names (e.g. `TaxRate = $B$1`) and 2D ranges (e.g. `Table = A1:C10`) never get `@` on import.
