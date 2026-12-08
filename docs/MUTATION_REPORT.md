# Mutation test report

Generated 2026-12-08T05:16:23.084Z by `node scripts/mutation-test.mjs`.
Suite under test: regression specs (`--grep-invert "@known-bug|@a11y"`), 18 tests, baseline green.

**Mutation score: 10/10 (100%)**

| ID | Risk | Injected regression | Result | Caught by |
|----|------|---------------------|--------|-----------|
| M1 | Tenant data leak | Campaign list stops filtering by owner (`src/lib/mock-db.ts`) | ✅ killed | "dashboard lists own seeded campaigns and none belonging to others"<br>"a campaign created by this customer is invisible to the other customer" |
| M2 | Auth bypass | Login accepts any password for a known user (`src/lib/mock-auth-service.ts`) | ✅ killed | "sign-in is rejected for wrong password with a non-revealing message" |
| M3 | Silent data loss | Create reports success but never stores the campaign (`src/lib/mock-db.ts`) | ✅ killed | "create a campaign: it appears in the list and every field persists"<br>"edit a campaign's details: changes persist and nothing else changes"<br>"a campaign created by this customer is invisible to the other customer" |
| M4 | Silent data loss | Edit reports success but ignores the submitted values (`src/lib/mock-db.ts`) | ✅ killed | "edit a campaign's details: changes persist and nothing else changes" |
| M5 | Auth bypass | Anonymous visitors are redirected to the home page instead of login (`src/utils/auth.ts`) | ✅ killed | "anonymous visitor is redirected to login from /customer/campaigns"<br>"anonymous visitor is redirected to login from /customer/campaigns/1"<br>"logging out ends the session - protected pages are no longer reachable" |
| M6 | Session not ended | Logout no longer clears the session cookie (`src/actions/logout-action.ts`) | ✅ killed | "logging out ends the session - protected pages are no longer reachable" |
| M7 | Invalid campaign | End-before-start validation removed (`src/types/campaign.ts`) | ✅ killed | "end date before start date is rejected" |
| M8 | Invalid campaign | Required-text-field validation removed (`src/utils/validation.ts`) | ✅ killed | "required fields are enforced and nothing is created" |
| M9 | Invalid campaign | Zip code format validation removed (`src/types/target-geography.ts`) | ✅ killed | "invalid zip code is rejected" |
| M10 | Wrong data shown | Dashboard shows the wrong devices column (`src/app/customer/campaigns/page.tsx`) | ✅ killed | "create a campaign: it appears in the list and every field persists" |

Build retries for the transient `next/font` download failure (FINDINGS A-11): M6 x2, M8 x2.

## How to read this

- **10/10 is a floor check, not a proof of completeness.** The mutants were
  chosen from the risk matrix in the README, so this shows the suite guards
  the risks it claims to guard. A tool like Stryker generating hundreds of
  mutants would find gaps; the obvious one is that the edit test deliberately
  skips dates and devices, which are covered by the known-bug tests instead
  (F-03 / F-04).
- **"Never ran" is not "survived".** An earlier version of M5 broke the
  TypeScript build, so zero tests ran and the script reported it as
  *survived*. The script now treats any run where no tests executed as
  **ERROR**, and M5 was rewritten into a compiling, equally realistic
  regression.
- Each mutant runs against a fresh copy of the app in a temp folder, so your
  source is never modified.
