# JamLoop SDET Challenge - E2E Test Suite

Playwright + TypeScript end-to-end tests for the JamLoop campaign app, plus a
quality findings report. The original app README is preserved at
[`docs/APP_README.md`](docs/APP_README.md).

> **About the "forked from" line:** GitHub shows this repository as forked from
> `elenanenashev/jamloop-challenge`, but it was forked from
> [`burketyler/jamloop-challenge`](https://github.com/burketyler/jamloop-challenge)
> on Dec 10, 2026, and builds on its last commit (`3f0e266`). It contains none
> of the other repository's commits. GitHub's public activity log shows the
> original repository was made public again on Dec 11; a visibility change
> splits existing public forks into a separate fork network, which is how this
> fork (and others created before that date) ended up with a different parent.

## My approach

Alongside the automated tests, I used the app like a customer would: logging
in, creating a campaign, editing it. I also tried to break the forms, because
that's where bad data gets in. That's how I found that the address fields
accept anything: "Florida" as a country, "Narnia" as a state, a Colorado ZIP
for a Florida address. For an ad platform, that's the targeting itself
([finding A-12](docs/FINDINGS.md#additional-observations)).

I used Claude Code throughout, the way I'd expect to work at JamLoop. My rule
was: don't trust a result until it's verified.

| Deliverable | Where |
|---|---|
| Automated tests | [`tests/`](tests) |
| Quality findings | [`docs/FINDINGS.md`](docs/FINDINGS.md) |
| CI pipeline | [`.github/workflows/e2e.yml`](.github/workflows/e2e.yml) |
| Mutation test of the suite | [`scripts/mutation-test.mjs`](scripts/mutation-test.mjs) → [`docs/MUTATION_REPORT.md`](docs/MUTATION_REPORT.md) |
| Verification of the proposed fixes | [`scripts/verify-fixes.mjs`](scripts/verify-fixes.mjs) → [`docs/FIX_VERIFICATION.md`](docs/FIX_VERIFICATION.md) |

**At a glance:** 32 tests (20 regression, 12 executable findings) in Chromium,
plus the 7 `@smoke` tests again in WebKit · ~30s locally, ~3 min on GitHub's runners · 0 flakes
in 472 parallel executions (`--repeat-each=6`, twice) · the regression suite catches
**10 out of 10** ([report](docs/MUTATION_REPORT.md)) deliberately injected regressions.

Four things in this submission go beyond "tests + a bug list":

1. **Findings are executable.** Each of the five main findings, and four of
   the additional observations, in `FINDINGS.md` has a test that
   asserts the *correct* behaviour and is marked `test.fail()`. The suite is
   green today; when a developer fixes a bug, its test flips to "unexpectedly
   passed" and fails the build, telling them to promote it into a permanent
   regression test. The bug report can't go stale.
2. **The suite is itself tested.** A small mutation-testing script injects
   realistic regressions (tenant data leak, auth bypass, silent data loss...)
   into a copy of the app and checks the suite catches each one. It replaces
   "I think these tests are good" with a number.
3. **The proposed fixes are proven, not just suggested.** The mirror image of
   mutation testing: `verify-fixes.mjs` applies each fix from `FINDINGS.md` to
   a copy of the app and checks that **exactly one** test flips (that
   finding's own known-bug test) and that nothing else breaks. On its first
   run it caught a flaw in my own F-01 test: one assertion needed the edit
   form to *exist*, so the test could never pass even after the correct fix.
   The `test.fail()` would never have flipped, and the finding would have gone
   stale without anyone noticing. Only applying the real fix could reveal that.
4. **Workflows were chosen by risk, not by page.** See the matrix below.

---

## a. Setup and running the tests

**Prerequisites:** Node.js 20+ (CI uses 22) and git. pnpm is run via `npx`, so
it doesn't need to be installed globally.

```bash
git clone <this-fork> && cd jamloop-challenge
npx pnpm@9.15.4 install --frozen-lockfile
npx playwright install chromium webkit
```

```bash
npx pnpm@9.15.4 test:e2e          # everything (builds + starts the app automatically)
npx pnpm@9.15.4 test:smoke        # 7 critical-path checks, ~5s
npx pnpm@9.15.4 test:regression   # everything except the known-bug tests
npx pnpm@9.15.4 test:known-bugs   # the executable findings only
npx pnpm@9.15.4 test:known-bugs:verify  # run findings WITHOUT test.fail() - each must fail at its bug assertion
npx pnpm@9.15.4 test:a11y         # axe-core WCAG 2.1 A/AA scan of the 4 key pages
npx pnpm@9.15.4 test:mutation     # mutation test (~10 min: one production build per mutant)
npx pnpm@9.15.4 test:fixes        # apply each proposed fix; exactly its own test must flip (~8 min)
node scripts/verify-fixes.mjs --check   # instant: do the fix patches still match the source?
npx pnpm@9.15.4 test:report       # open the last HTML report (traces, screenshots, video on failure)
```

(If you have pnpm installed, `pnpm test:e2e` etc. works the same.)

You don't need to start the app. Playwright's `webServer` runs
`next build --no-lint && next start` and waits for it. If something is already
listening on port 3000 locally, it's reused. Set `BASE_URL` to point the
suite at a deployed environment instead.

> **Why `--no-lint`?** The repo's own `pnpm build` currently fails on an ESLint
> error (finding A-4, and the error is the F-01 security bug). The tests target
> the app *as shipped*; patching the app to get a green build would hide the
> problem.

## b. Why these workflows

I scored candidate workflows on **impact** (what does it cost JamLoop or the
customer if it breaks?) × **likelihood** (how complex or change-prone is it?),
1-5 each:

| Workflow | Impact | Likelihood | Risk | Automated? |
|---|:-:|:-:|:-:|---|
| **Create campaign** (the product's core action) | 5 | 4 | **20** | ✅ full field round-trip |
| **Edit campaign** (adjusting live spend) | 5 | 4 | **20** | ✅ field round-trip (found F-03, F-04) |
| **Tenant isolation** (customers are competitors) | 5 | 3 | **15** | ✅ data-driven user matrix |
| **Login / session / logout** (gate to everything) | 5 | 3 | **15** | ✅ incl. negative cases (found F-05) |
| **Form validation** (bad data reaching billing) | 3 | 4 | **12** | ✅ required, date order, zip |
| **Accessibility** of key pages | 3 | 3 | **9** | ✅ axe gate on serious/critical |
| Marketing home page | 1 | 1 | 1 | ❌ low value, use visual/smoke check |
| "Forgot password" | 2 | 1 | 2 | ❌ not implemented (A-8) |

Things I deliberately did **not** do:
- **No assertions on exact seed data or row counts.** The in-memory DB is shared
  by every test and run, so counts drift. Tests assert on data they create or on
  "contains/doesn't contain".
- **No logging in through the UI in every test.** A `setup` project logs each
  user in once and saves `storageState`. Only the auth specs use the login form.
- **No end-to-end testing of what belongs at lower levels.** Regex edge cases
  (every zip format, every budget string) belong in a Zod schema unit test. E2E
  covers one valid and one invalid case per rule, to prove the rule is wired up.

Every create/edit test reads the **entire record back** instead of checking
"a row appeared". That choice is what exposed F-03 (dates swapped) and F-04
(devices dropped): both show a success screen and a correct-looking list.

### Test architecture

```
tests/
  auth.setup.ts              logs each customer in once → tests/.auth/*.json
  support/
    data.ts                  users, seed ids, campaign factory (unique names)
    pages.ts                 page objects: LoginPage, CampaignsPage, CampaignForm
    fixtures.ts              injects page objects + `seedCampaign` helper
  specs/                     regression suite - must always pass
    auth.spec.ts             @smoke login, logout, redirects, validation
    campaigns.spec.ts        @smoke create/edit round-trip, validation
    tenant-isolation.spec.ts @smoke user × user visibility matrix
    a11y.spec.ts             @a11y  axe WCAG 2.1 A/AA
  known-bugs/
    known-bugs.spec.ts       @known-bug executable findings (test.fail)
scripts/
  mutation-test.mjs          inject a bug  -> does the suite go red?
  verify-fixes.mjs           apply a fix   -> does exactly the right test flip?
  lib/harness.mjs            shared: temp copy of the app, patching, running Playwright
```

- **Locators:** accessible role + label first (`getByRole`, `getByLabel`). That's
  resilient, and it doubles as an a11y check: if a test can't find a control by
  its label, a screen reader can't either. The app has no `data-testid`s. The few
  MUI-class selectors are isolated in `pages.ts`.
- **Data isolation:** edit tests create their own campaign via the
  `seedCampaign` fixture and never touch seed data, so tests are
  order-independent and parallel-safe.
- **Cross-browser where it counts:** the `webkit-smoke` project runs the
  `@smoke` critical path in Safari's engine on every run. That's a deliberate
  cost/coverage trade-off, since the full suite in a second engine doubles
  runtime for mostly duplicate signal.
- **Hydration-safe page objects:** forms are only filled, and dashboard links
  only clicked, after React has hydrated that exact element
  (`waitForHydration`). Without this, WebKit silently discards typed input, and
  on slow CI runners a link click could be lost (caught by a nightly run). See
  FINDINGS A-10, and testability note 7 for the `Secure` cookie handling in
  http test runs.
- **Guarding `test.fail()`:** a known-bug test "passes" on *any* failure,
  including a broken selector. `test:known-bugs:verify` removes the annotation
  so you can confirm each failure lands on the bug assertion. All 12 were
  checked this way.
- **Build flakiness is handled precisely, not broadly:** `next/font/google`
  downloads Roboto during every build (FINDINGS A-11). The mutation script
  retries only that specific failure and records each retry in the report.
  In a real pipeline I'd fix it at the source (the unused `@fontsource/roboto`
  dependency) rather than retry.

## c. What I'd add with more time

1. **Lower-level tests where they're cheaper:** Zod schema unit tests
   (budget/zip/date rules, including A-2, A-3, A-9) and `MockDb` unit tests
   (F-01, F-03, F-04 would each be a 5-line test running in milliseconds).
   E2E should prove the wiring; units should prove the rules.
2. **API-level tests for the server actions,** including the authorization
   matrix (every action × owner/non-owner/anonymous/forged token) without a
   browser.
3. **Wider cross-browser coverage.** WebKit already runs the smoke suite and
   it paid off: it exposed the hydration race (A-10) that Chromium's speed
   hides. Next steps would be Firefox, and the full regression suite in WebKit
   nightly.
4. **Timezone matrix** using Playwright's `timezoneId`, plus an injectable
   server clock, to turn A-5 (UTC vs local dates) into a deterministic test.
5. **Visual regression** (`toHaveScreenshot`) on the dashboard table and form
   layouts, run in a pinned Docker image to avoid font-rendering noise.
6. **Keyboard-only journeys,** since axe missed the double tab stops in A-6.
   A scripted "create a campaign with only the keyboard" test would catch focus
   traps and ordering problems.
7. **Session edge cases:** expired token, concurrent sessions, logout in one
   tab while editing in another.

## d. Organizing hundreds of tests

The current layout is already built to scale. At hundreds of tests I would:

- **Organize by feature/domain** (`specs/campaigns/`, `specs/auth/`,
  `specs/billing/`...), mirroring the app's `src/features/` folders, with page
  objects split per feature (`support/pages/campaigns/...`). Each team owns its
  folder (`CODEOWNERS`).
- **Tag on two axes,** *suite* (`@smoke`, `@regression`, `@a11y`,
  `@known-bug`) and *risk/area* (`@tenant`, `@payments`), so CI can select
  by `--grep` rather than file path.
- **Seed data through the API, not the UI.** UI-driven setup like
  `seedCampaign` is fine at 20 tests and painful at 500. The fixture would call
  an API or test endpoint, with the same interface, so the tests don't change.
- **Isolate data per worker:** one tenant/user per Playwright worker
  (`workerIndex`) once a real DB exists, which removes cross-test interference.
- **Quarantine, don't delete, flaky tests:** a `@quarantine` tag runs
  non-blocking, with a tracked ticket and an owner, and a weekly review.
- **Run lint on the tests themselves** (`eslint-plugin-playwright`) to ban
  `waitForTimeout`, unscoped `page.locator('div')` and missing `await`.
- **Keep the mutation score as a quality metric,** adding a mutant whenever a
  production incident slips past the suite.

## e. CI/CD integration

[`.github/workflows/e2e.yml`](.github/workflows/e2e.yml) runs on this fork
today:

| Trigger | What runs | Why |
|---|---|---|
| Every PR and push to `main` | Full suite (regression + known-bugs + a11y) in Chromium, plus `@smoke` in WebKit | ~3 min on GitHub's runners; cheap enough to run everything |
| Nightly (cron) | The above, then the **mutation test** and **fix verification**, with both reports published to the job summary | Too slow (~15 min each on GitHub's runners) for every PR; nightly detects suite rot |
| Manual (`workflow_dispatch`) | Optional suite-quality run | On-demand checks |

Parallelism is sized to the app, not the machine: the app under test is a
single Node process, so 8 local workers gave the same throughput as 4 (120s vs
127s) while saturating the server (one page load took 22s and timed tests
out). Local runs use 4 workers and CI uses 2.

Details: pnpm and Playwright browser caching, `retries: 1` in CI only (a test
that passes on retry is reported as **flaky**, not hidden), `forbidOnly`
so a stray `test.only` can't silently skip the suite, and the HTML report,
traces and JUnit XML uploaded as artifacts **even on failure**.

How I'd evolve this in a real pipeline:

1. **PR gate:** `@smoke` on every commit (<1 min), full regression required to merge.
2. **Shard** with `--shard=i/N` across a matrix once the suite exceeds ~5 minutes,
   merging blob reports into one HTML report.
3. **Post-deploy:** run `@smoke` against staging/production via `BASE_URL`
   as a deploy gate, with automatic rollback on failure.
4. **Cross-browser and visual** suites nightly rather than per PR.
5. **Report** JUnit results to the PR, track flake rate over time, and alert on
   the known-bug tests flipping (a bug was fixed, so promote the test).
