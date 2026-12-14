# Fix verification report

Generated 2026-12-10T00:41:14.938Z by `node scripts/verify-fixes.mjs`.
Suite: every Chromium test (regression, known bugs, a11y), 30 tests, baseline as expected.

**8/8 proposed fixes verified.** Verified means: with the fix applied, the
matching known-bug test (and only that test) flips to *expected to fail, but passed*, and
every regression test still passes.

| Finding | Proposed fix | Files | Result | Effect on the suite |
|---------|--------------|-------|--------|---------------------|
| F-01 | Scope campaign reads to the owner | `src/lib/mock-db.ts` | ✅ verified | flipped: "customer two cannot open customer one's campaign by URL"<br>nothing else changed |
| F-02 | HMAC-sign the session cookie and verify it (constant-time) on every request | `src/utils/auth.ts`<br>`src/features/auth/actions/login-action.ts` | ✅ verified | flipped: "a hand-crafted, unsigned SESSION_TOKEN is not accepted"<br>nothing else changed |
| F-03 | Stop swapping start and end dates on update | `src/lib/mock-db.ts` | ✅ verified | flipped: "F-03 · saving a campaign without changes keeps its start and end dates"<br>nothing else changed |
| F-04 | Stop overwriting submitted devices with the stored ones | `src/lib/mock-db.ts` | ✅ verified | flipped: "F-04 · changing a campaign's devices is persisted"<br>nothing else changed |
| F-05 | Require a session on the create page | `src/app/customer/campaigns/create/page.tsx` | ✅ verified | flipped: "anonymous visitor is redirected to login from /customer/campaigns/create"<br>nothing else changed |
| A-1 | Compare passwords case-sensitively | `src/lib/mock-auth-service.ts` | ✅ verified | flipped: "A-1 · password check is case-sensitive"<br>nothing else changed |
| A-2 | Anchor the budget regex to digits only | `src/types/campaign.ts` | ✅ verified | flipped: "A-2 · a non-numeric budget is rejected"<br>nothing else changed |
| A-3 | Accept 4 digits after the dash (ZIP+4) | `src/types/target-geography.ts` | ✅ verified | flipped: "A-3 · a ZIP+4 code (80134-1234) is accepted"<br>nothing else changed |

## How to read this

- **Why "exactly one test flips" matters.** A known-bug test is only useful if
  it changes result when, and only when, its own bug is fixed. If a fix
  flipped two tests, one of them would be coupled to the wrong bug. If it
  flipped none, the test could never signal the fix, and the finding would
  stay "open" forever.
- **It already caught a real problem.** On the first run, F-01 did *not*
  flip. The fix worked (the not-found page appeared), but the test also
  asserted that the Name field didn't contain "Campaign One", and with the fix
  the field doesn't exist at all, so that assertion could never pass. The test
  now asserts that the edit form isn't rendered. Neither a code review nor
  `VERIFY_KNOWN_BUGS=1` would have revealed that; only applying the real fix
  did.
- **The fixes are minimal, not ideal.** They're the smallest change that
  addresses each root cause, written as exact patches in
  [`scripts/verify-fixes.mjs`](../scripts/verify-fixes.mjs). The findings doc
  notes the better long-term fixes (e.g. auth enforced in the shared layout or
  middleware for F-05).
- Each fix runs against a fresh copy of the app in a temp folder; the source
  in this repo is never modified.
- **Surprise failures are re-checked once.** A nightly CI run reported A-2 as
  failed: with the fix applied, the unrelated "edit a campaign" test failed
  too. The logs showed it timed out clicking a dashboard link on a slow
  runner; the same test passed in the other 8 runs that night and on earlier
  nights with the identical fix. Two changes followed: the page object now
  waits for the link to hydrate before clicking (the root cause), and the
  script now re-runs any unexpected failure once with the fix still applied.
  A real side effect of a fix fails again; a timing hiccup doesn't, and is
  reported as "flaky" instead of failing the fix.
