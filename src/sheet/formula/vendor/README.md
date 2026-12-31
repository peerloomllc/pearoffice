# Vendored: fast-formula-parser 1.0.19

MIT, by Lester Lyu (https://github.com/LesterLyu/fast-formula-parser). Copied
from the npm release because upstream has not shipped since 2023 and PearOffice
needs local changes. See `DECISIONS.md` (formula engine) and
`spikes/formula/RESULTS.md`.

Changes from upstream:

- Every `**` replaced. The `**` operator gives different low bits on different
  V8 versions and cannot be patched, unlike `Math.pow` (see
  `src/shared/formula/detmath.js`). Integer powers of constants became
  literals, squares became `x * x`, the rest became `Math.pow`.
- `grammar/diagram.js` removed (dev-only).
- `OFFSET` added to `funsNeedContextAndNoDataRetrieve` in `grammar/hooks.js`,
  so PearOffice's OFFSET (in `src/shared/formula/newer.js`) gets the reference
  itself rather than its values.

- Spilling formulas (proposals/2026-10-04-spilling-formulas.md):
  `grammar/utils.js` applies operators value by value when either side is an
  array, with Excel's broadcasting; `grammar/hooks.js` lets a reference to a
  cell holding an error return that error when arrays are allowed;
  `ROWS` and `COLUMNS` in `formulas/functions/reference.js` count arrays.

- Counting the work of a formula (`src/sheet/formula/limits.js`): `spend` and
  `costOf` in `grammar/hooks.js` (which also keeps the function's name in
  `this.calling`), `spendBlock` in `grammar/utils.js`, `spendText` for `&` in
  `formulas/operators.js`.
- `formulas/functions/reference.js`: `VLOOKUP` and `HLOOKUP` take their
  wildcards from `src/sheet/formula/wildcard.js`, and `VLOOKUP` finds rows with
  `src/sheet/formula/kept.js` and reads only the cells it needs from a range.
  `INDEX` keeps the tab of its range.
- Excel's answers (DECISIONS.md 2026-12-31, `test/basic-functions.test.js`):
  `formulas/operators.js` compares text without capitals and numbers at 15
  digits, and `--TRUE` is 1; `IF` reads its test; `CEILING`, `FLOOR`, `MROUND`,
  `PRODUCT` and `SUMPRODUCT` in `math.js`; `CONCAT`, `MID`, `REPLACE`, `REPT`,
  `RIGHT` and `TEXT` in `text.js`; `DATEDIF` (MD), `EDATE`, `EOMONTH`,
  `ISOWEEKNUM`, `TIME`, `WEEKNUM`, `WORKDAY.INTL` and `YEARFRAC` in `date.js`;
  `ssf/ssf.js` rounds the decimals it shows at 15 digits.
- Empty cells: `formulas/helpers.js` (`accept`, `acceptNumber`) and
  `formulas/operators.js` (`compareOp`) take null as 0, "" or FALSE, and
  `EMPTY_CELL` in `grammar/hooks.js` is what a function gives when its answer is
  an empty cell. Upstream gave #NULL! for that.
- `grammar/hooks.js`: an older function name is worked out as the newer one
  (`src/sheet/formula/older.js`).
- `grammar/parsing.js`: one to three letters are a column only beside a colon,
  else a name. `grammar/lexing.js` and `grammar/utils.js` read `$A:$A` and
  `$1:$1`.
- `formulas/functions/math.js`: factorials past the largest number are not
  multiplied out. `formulas/functions/date.js`: holidays are looked up in a set.
  `formulas/helpers.js`: `flattenDeep` works for lists of any length.

`test/formula-vendor.test.js` fails if a `**` comes back.
