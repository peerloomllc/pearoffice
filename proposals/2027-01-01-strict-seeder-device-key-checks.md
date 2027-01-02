# Strict key checks for seeder and device records

**Status:** approved by Tim 2027-01-01.

**Goal:** reject non-string keys in `deviceName`, `seeder` and `seederOff` ops inside `applyMembershipOp` by using `isKey` instead of `HEX64.test`.

**Tier:** T3. Changes apply-side validation rules in `src/worklet/membership.js`; every peer must skip the same entries.

## Context

Writer keys in `inviteUse`, `admit` and `role` already use `isKey(k)` (`typeof k === 'string' && HEX64.test(k)`). `deviceName` (`r.deviceKey`, `r.writerKey`), `seeder` (`r.seederKey`) and `seederOff` (`r.seederKey`) still call `HEX64.test(val || '')`, which coerces a single-element array such as `[GOOD]` to a string and accepts it.

Found by reading during PR #377; no real-world failure has been seen.

## Scope

What changes:
- `src/worklet/membership.js`: switch lines 503, 517 and 528 from `HEX64.test(... || '')` to `isKey(...)`.
- `test/bad-entries.test.js`: add cases exercising `BAD` (including `[GOOD]`, `7` and `null`) against `deviceName`, `seeder` and `seederOff`.
- `DECISIONS.md`: record this T3 decision.

What does not change:
- Wire format, valid records, signatures and all other `HEX64.test` call sites (`foundingOps`, `checkAvatar`, `parseInviteLink`, `sheet` and `invite`).

## Compat

Valid records always encode keys as 64-char lowercase hex strings and behave identically on old and new builds. Only a hostile signed op carrying a coerced non-string such as `[GOOD]` would be accepted by older builds and skipped by newer ones.

## Verify

- `node --test test/bad-entries.test.js`: verifies all `BAD` values are skipped for `deviceName`, `seeder` and `seederOff`, while `GOOD` still applies.
- `npm test` (or relevant membership/seeder tests) wrapped in `systemd-run --user --scope -q -p MemoryMax=20G -p MemorySwapMax=0`.

## Rollback

Revert the PR. Valid existing files and views are unaffected.

## RCA readiness

If any legitimate `deviceName`, `seeder` or `seederOff` op is unexpectedly skipped, inspect the apply log line (`skip deviceName: bad device name`, `skip seeder: bad seeder record` or `skip seederOff: bad seeder-off record`) to check the key's runtime type.

## Open questions

None.
