# Quality Findings

Exploratory session on the JamLoop campaign app (commit `3f0e266`, production
build, Chromium, en-US, America/Edmonton timezone).

**The main findings are executable.** F-01 to F-05 (and A-1 to A-3, A-12) each have a reproduction in
[`tests/known-bugs/known-bugs.spec.ts`](../tests/known-bugs/known-bugs.spec.ts),
written as the behaviour we *want* and marked `test.fail()`. The suite is green
today; the moment a bug is fixed its test reports *"expected to fail, but
passed"* and turns the build red, prompting the fixer to delete the
`test.fail()` line and keep the test as a regression guard. This document can't
silently drift out of date.

Run them: `pnpm test:known-bugs`. Prove each fails for the right reason (not a
broken selector): `pnpm test:known-bugs:verify`.

**The proposed fixes are verified too.** `pnpm test:fixes` applies each "Fix"
below to a copy of the app and confirms that exactly that finding's test flips
and every regression test still passes. Results:
[`docs/FIX_VERIFICATION.md`](FIX_VERIFICATION.md). The exact patches live in
[`scripts/verify-fixes.mjs`](../scripts/verify-fixes.mjs), ready for a developer
to use.

| ID | Finding | Type | Severity |
|----|---------|------|----------|
| [F-01](#f-01) | Any customer can read any other customer's campaign by URL | Security / functional | **High** |
| [F-02](#f-02) | Session cookie is unsigned JSON - anyone can impersonate any user | Security | **High** |
| [F-03](#f-03) | Saving a campaign swaps its start and end dates | Functional (data corruption) | **High** |
| [F-04](#f-04) | Device changes are silently discarded on save | Functional (silent data loss) | **High** |
| [F-05](#f-05) | Create page is reachable while logged out; submitting loses all input | Functional / usability | **Medium** |

Severity reflects business impact for an ad platform: anything that exposes one
customer's data to another, or makes a live campaign spend on the wrong dates
or devices, is High.

---

## F-01

### Any customer can read any other customer's campaign by URL (IDOR)

**Description.** The campaign list is correctly filtered per customer, but the
edit page loads a campaign by id alone. Customer Two can open Customer One's
campaign - name, budget, dates, targeting - by changing the number in the URL.
Ids are sequential (`1`, `2`, `3`...) so every campaign on the platform is
trivially enumerable.

Interesting detail: **the production build already knew.** `pnpm build` fails
ESLint with `'_userId' is defined but never used` - and that unused parameter is
exactly the ownership check that's missing. The linter caught the security bug;
the build is just broken instead (see A-4).

**Steps to reproduce**
1. Sign in as `2@test.com` / `Test123`. The dashboard shows only Campaign Three and Four.
2. Navigate to `/customer/campaigns/1`.

**Expected.** The not-found page ("Oops!"), indistinguishable from a campaign
that doesn't exist, so ids can't be probed.

**Actual.** The full edit form for Customer One's "Campaign One" ($1,000 budget,
publishers, targeting). If Customer Two clicks *Save*, the write is blocked
server-side (the update *is* scoped to the owner) - but the UI redirects to the
dashboard as if it succeeded, with no error.

**Severity: High.** Cross-tenant exposure of commercially sensitive data
(competitor budgets and targeting) on a multi-tenant platform.

**Root cause.** `MockDb.getCampaignById(id, _userId)` ignores `_userId`
(`src/lib/mock-db.ts`). **Fix:** filter by `campaign.userId === userId`, as
`updateCampaign` already does, and surface a failed update as an error.

**Test:** `F-01 · Cross-tenant campaign access (IDOR)`

---

## F-02

### Session cookie is unsigned JSON - anyone can impersonate any user

**Description.** After login the server sets `SESSION_TOKEN` to URL-encoded
plain JSON, e.g. `{"expires":"…","id":"1","roles":["customer"],…}`. The server
trusts it on every request without any signature or server-side session lookup.
Anyone who can set a cookie can become any user, with no password.

**Steps to reproduce**
1. In a fresh browser, open DevTools → Application → Cookies → `localhost`.
2. Add `SESSION_TOKEN` = `%7B%22id%22%3A%222%22%2C%22roles%22%3A%5B%22customer%22%5D%2C%22expires%22%3A%222099-01-01T00%3A00%3A00Z%22%7D` (i.e. `{"id":"2","roles":["customer"],"expires":"2099-01-01T00:00:00Z"}`).
3. Visit `/customer/campaigns`.

**Expected.** Redirect to `/login` - the token is not one the server issued.

**Actual.** Customer Two's dashboard (Campaign Three, Campaign Four). The
`expires` field is also attacker-controlled, so forged sessions never expire.

**Severity: High.** Complete authentication bypass. (The code comments
acknowledge this is a mock; the finding is that nothing - no test, no TODO in
the production checklist - guards against it shipping. The executable test
now does.)

**Root cause.** `getSession()` does `JSON.parse(cookie)` (`src/utils/auth.ts`).
**Fix:** sign the token (e.g. JWT/`iron-session`) or store an opaque session id
server-side; derive expiry server-side. The verified minimal version
HMAC-signs the cookie with a server secret, compares signatures in constant
time, and rejects expired tokens (about 20 lines, in `verify-fixes.mjs`).

**Test:** `F-02 · Session cookie can be forged`

---

## F-03

### Saving a campaign swaps its start and end dates

**Description.** Any save on the edit page - even with no changes - stores the
start date as the end date and vice versa. The campaign now ends before it
starts. Opening and saving it again is then blocked by the form's own
"End date must be on or after start date" validation, so the customer is stuck
until they manually re-enter both dates.

**Steps to reproduce**
1. Sign in as `1@test.com` and create a campaign running **12/14/2026 → 01/13/2027**.
2. Open it from the dashboard and click **Save Campaign** without changing anything.
3. Open it again.

**Expected.** 12/14/2026 → 01/13/2027.

**Actual.** **01/13/2027 → 12/14/2026** (verified in the automated run).

**Severity: High.** Silent corruption of the field that controls when money is
spent. For an ad platform, wrong flight dates mean ads not running when
contracted, or running when they shouldn't.

**Root cause.** `MockDb.updateCampaign` assigns `startDate: campaign.endDate`
and `endDate: campaign.startDate` (`src/lib/mock-db.ts`). Note the server
validates the request *before* this point, so validation can't catch it.

**Test:** `F-03 · saving a campaign without changes keeps its start and end dates`

---

## F-04

### Device changes are silently discarded on save

**Description.** Changing a campaign's target devices and saving shows no error
and returns to the dashboard, but the devices are unchanged. Every other field
saves correctly, which makes this easy to miss in manual testing.

**Steps to reproduce**
1. Sign in as `1@test.com`; create a campaign with Devices = **CTV**.
2. Open it, change Devices to **Web Browser** only, click **Save Campaign**.
3. Check the Devices column on the dashboard, or reopen the campaign.

**Expected.** Devices = Web Browser.

**Actual.** Devices = CTV. No error was shown.

**Severity: High.** Silent data loss on a targeting field; the customer
believes ads are going to one channel while they go to another (CTV inventory
in particular is priced very differently).

**Root cause.** `updateCampaign` spreads the request, then overwrites with
`devices: existing.devices`. **Fix:** remove the override.

**Test:** `F-04 · changing a campaign's devices is persisted`

---

## F-05

### Create page is reachable while logged out; submitting loses all input

**Description.** `/customer/campaigns`, `/customer/campaigns/[id]` redirect
anonymous visitors to login, but `/customer/campaigns/create` does not - it never
calls `assertSession()`, and the shared `customer/layout.tsx` has no guard. A
logged-out user (e.g. after their session expires, or from a bookmark) can
fill in the entire form; only on submit does the
server action redirect them to login, discarding everything they typed.

**Steps to reproduce**
1. Log out (or use a private window).
2. Navigate to `/customer/campaigns/create`.
3. Fill every field and click **Create Campaign**.

**Expected.** Redirect to `/login` on step 2 (ideally returning to the form after
sign-in).

**Actual.** The form renders and accepts input; on submit the user lands on
`/login` and all input is lost.

**Severity: Medium.** No data exposure (the server action still checks the
session), but a frustrating, trust-eroding loss of work - and it shows auth is
enforced per-page by convention rather than centrally, which is how F-01-style
gaps creep in.

**Fix.** Minimal (verified): call `assertSession()` at the top of the create
page. Better long-term: enforce auth once in `src/app/customer/layout.tsx` (or Next
middleware) for every `/customer/*` route.

**Test:** `F-05 · Create page is not protected` (found by the automation, not by
reading code - the regression test for "anonymous users are redirected" failed
on this route.)

---

## Additional observations

Lower-severity items, kept brief. Those marked ▶ also have an executable test.

| ID | Observation | Type | Sev. |
|----|-------------|------|------|
| A-1 ▶ | Passwords are compared case-insensitively: `TEST123` and `tEST123` log in as `Test123`. Shrinks the password space dramatically. (`mock-auth-service.ts` lower-cases both sides.) | Security | Medium |
| A-2 ▶ | Budget accepts any text ("lots of money", "-500"): the regex `/[0-9]*/` is unanchored and matches the empty string, so it matches everything. A non-numeric budget then flows to downstream billing. | Validation | Medium |
| A-3 ▶ | Valid ZIP+4 codes (`80134-1234`) are rejected with a generic "Invalid" message: the regex expects 3 digits after the dash instead of 4. | Validation | Low |
| A-4 | `pnpm build` (the README's production build) fails out of the box on an ESLint error - which is the F-01 bug. The test harness uses `next build --no-lint` so we test the app as shipped rather than patching it. | Build / process | Medium |
| A-5 | Dates on the dashboard are rendered in **UTC** (`toISOString()`), while the edit form uses the browser's local time. In North America every evening, the dashboard shows each campaign one day later than the form does. Not automated: the result depends on the server's wall clock, which tests can't control (see Testability). | Functional | Medium |
| A-6 | Every header/CTA "button" is a `<button>` nested inside a `<a>`. Keyboard users hit **two tab stops per control** (login page: logo → *Sign In* link → *Sign In* button → username). axe-core reports **zero** violations here - its rule doesn't cover this pattern - so this was only found by a manual keyboard walk. | Accessibility | Low |
| A-7 | The generic error page (`error.tsx`) references `/images/not-found-icon.png`, which doesn't exist (HTTP 404) - the error page shows a broken image. | Functional | Low |
| A-8 | "I forgot my password" is `<Link href="">` - it reloads the login page. A dead end for locked-out users. | Usability | Low |
| A-9 | Copy/logic mismatches in validation: the message says end date must be "**on or after**" start date but the check is a strict `>` on full timestamps; and the server-side enum messages for Devices and Gender name the wrong field ("Please enter a valid Publishers" - copy-paste in `campaign.ts` / `target-demography.ts`). The UI's dropdowns stop users reaching the enum messages, but any API client would see them. | Code quality | Low |

| A-10 | **Input typed before hydration is silently discarded.** The forms are server-rendered, then React hydrates them; anything entered in between is wiped. In WebKit, filling the login form immediately after load and clicking *Sign In* yields "Username is required." even though the field visibly had text. Fast typists and password-manager autofill on slower devices are the likely real-world victims. Found only because the suite also runs in WebKit. | Functional / cross-browser | Low |
| A-11 | **Builds depend on Google's servers.** `layout.tsx` uses `next/font/google`, which downloads Roboto during *every* build. During the mutation run (11 builds in ~8 min) several builds failed with `An error occurred in next/font … Cannot read properties of null`. The builds can't run offline or behind a restrictive firewall, and CI fails intermittently. `@fontsource/roboto` (a local copy of the same font) is **already in `package.json` but unused**, so the fix is to import it and drop `next/font/google`. | Build reliability | Medium |
| A-12 ▶ | **Campaign geography is never checked against real places.** Found by manual exploratory testing, not by reading code. Country, State and City only have to be non-empty, and the ZIP is never compared with the state. In the running app, a campaign with Country `Florida` (a state), State `Narnia`, City `12345` and a Colorado ZIP (`80202`) saved with no warning and appears on the dashboard as targeting the country "Florida". Geography *is* the targeting: an ad system can't serve to a country called Florida, so the campaign would likely reach no one, or an unintended default, while the customer believes it's live. Suggested fix: Country and State as dropdowns (states depending on the country), and a ZIP-to-state check against reference data or an address-validation API. One test per field, so each part can be fixed and verified on its own. | Validation / targeting | Medium |

## Testability notes

These shaped how the suite is built and are worth raising with engineering:

1. **No `data-testid`s or stable hooks.** Most controls are reachable by
   accessible role/label (good - that's what the suite uses), but chip values
   and helper text are only reachable via MUI class names. Those are isolated in
   one page-object file so an MUI upgrade is a one-file fix.
2. **Shared, unresettable in-memory state.** All tests, workers and runs share
   one `MockDb`, with no seed/reset endpoint. The suite copes by never mutating
   seed data (edit tests create their own campaign) and generating unique names,
   but parallel-safe data setup is a hard requirement once there's a real DB. A
   test-only `POST /__test/reset` or per-test tenant would remove a whole class
   of flakiness.
3. **Server clock isn't controllable.** Date logic (A-5, `disablePast`, default
   start = "today") depends on the server's wall clock. Playwright can fake the
   *browser* clock, not the Next server's. An injectable clock would make date
   bugs deterministic to test.
4. **Sectioned MUI date inputs.** `fill()` doesn't work on them; the suite types
   digits after a select-all. Documented in the page object.
5. **Nested-interactive markup** (A-6) makes `getByRole("button", { name: "Sign In" })`
   ambiguous on the login page - locators must be scoped to the form.
6. **No "hydrated" signal** (A-10). Tests must wait for the network to go idle
   before typing. A `data-hydrated` attribute on `<body>` set in a root
   `useEffect` would give tests (and monitoring) a precise readiness signal.
7. **`Secure` session cookie vs. plain-http test runs.** When Playwright
   re-injects the saved session into WebKit over `http://localhost`, the cookie
   arrives as `SameSite=None` and is never sent, so every pre-authenticated
   WebKit test is silently logged out (Next.js streams a 200 and redirects
   client-side, so it doesn't even fail fast). The auth setup stores the cookie
   as non-Secure/Lax for http targets only; HTTPS environments are untouched.
