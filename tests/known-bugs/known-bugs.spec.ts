import { test, expect } from "../support/fixtures";
import { USERS, buildCampaign, type CampaignData } from "../support/data";
import { CampaignForm, CampaignsPage, LoginPage } from "../support/pages";

/*
 * EXECUTABLE FINDINGS
 * -------------------
 * Findings F-01..F-05, A-1..A-3 and A-12 in docs/FINDINGS.md have a reproduction
 * here, written as the test we WANT to pass, and marked `test.fail()`:
 *
 *   - Today:   the assertion fails  -> Playwright reports "expected failure" -> suite is green.
 *   - Fixed:   the assertion passes -> Playwright reports "expected to fail, but passed" -> suite is RED.
 *
 * That red is intentional: it tells whoever fixed the bug to delete the
 * `test.fail()` line, which promotes the reproduction into a permanent
 * regression test. The findings doc therefore can never silently go stale.
 *
 * Two guards against "false expected failures" (test.fail() is satisfied by
 * ANY failure, including a broken selector):
 *   - VERIFY_KNOWN_BUGS=1 drops the annotation so each test fails for real;
 *     the failure must point at the final assertion(s), not at setup.
 *   - scripts/verify-fixes.mjs applies each proposed fix and checks that
 *     exactly the matching test (by its `finding` annotation) flips.
 */
// Marks the current test as "expected to fail" (Python: @pytest.mark.xfail(strict=True)),
// unless VERIFY_KNOWN_BUGS=1 is set, in which case it runs as a normal test.
const expectBug = (reason: string) => {
  if (process.env.VERIFY_KNOWN_BUGS !== "1") test.fail(true, reason);
};

// Test options: the @known-bug tag (to run/skip these as a group) and a link
// to the finding. verify-fixes.mjs reads this link to match tests to fixes.
const knownBug = (id: string) => ({
  tag: "@known-bug",
  annotation: { type: "finding", description: `docs/FINDINGS.md#${id.toLowerCase()}` },
});

test.describe("F-01 · Cross-tenant campaign access (IDOR)", () => {
  test.use({ storageState: USERS.customerTwo.storageState }); // logged in as customer TWO

  // Checks: customer two can't open customer one's campaign by typing its URL.
  // Should: "Oops!" not-found page. Today: customer one's campaign is shown.
  test("customer two cannot open customer one's campaign by URL", knownBug("F-01"), async ({ page }) => {
    expectBug("F-01: getCampaignById ignores the userId - any campaign id is readable");

    await page.goto("/customer/campaigns/1"); // owned by customer one
    await expect(page.getByRole("heading", { name: "Oops!" })).toBeVisible();
    // The form must not render at all. (An earlier `not.toHaveValue("Campaign One")`
    // needed the field to EXIST, so this test could never pass even after the
    // correct fix - caught by scripts/verify-fixes.mjs.)
    await expect(page.locator("#update-campaign-form")).toHaveCount(0);
  });
});

test.describe("F-02 · Session cookie can be forged", () => {
  // Checks: a fake session cookie (made up by hand, never issued by the
  // server) does not log anyone in.
  // Should: redirect to /login. Today: it logs in as customer two.
  test("a hand-crafted, unsigned SESSION_TOKEN is not accepted", knownBug("F-02"), async ({ browser, baseURL }) => {
    expectBug("F-02: the session token is plain JSON with no signature");

    // No login at all. We simply claim to be user "2".
    const forged = { expires: "2099-01-01T00:00:00.000Z", id: "2", roles: ["customer"], firstName: "x", lastName: "y" };
    const context = await browser.newContext(); // a fresh browser session, never logged in
    await context.addCookies([ // plant the fake cookie in it
      { name: "SESSION_TOKEN", value: encodeURIComponent(JSON.stringify(forged)), url: baseURL! },
    ]);
    const page = await context.newPage();
    await page.goto("/customer/campaigns");

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("link", { name: "Campaign Three" })).toHaveCount(0);
    await context.close();
  });
});

test.describe("Campaign edits", () => {
  test.use({ storageState: USERS.customerOne.storageState }); // logged in as customer one

  // Checks: clicking Save without changing anything keeps the campaign's dates.
  // Should: dates unchanged. Today: start and end dates get swapped.
  test("F-03 · saving a campaign without changes keeps its start and end dates", knownBug("F-03"), async ({
    page,
    seedCampaign,
  }) => {
    expectBug("F-03: MockDb.updateCampaign swaps startDate and endDate");

    const { id, data } = await seedCampaign();
    await (await CampaignForm.gotoEdit(page, id)).submit(); // open it and Save, changing nothing
    await new CampaignsPage(page).expectLoaded();

    const after = await (await CampaignForm.gotoEdit(page, id)).read(); // reopen, read what was saved
    expect({ start: after.startDate, end: after.endDate }).toEqual({ start: data.startDate, end: data.endDate });
  });

  // Checks: changing a campaign's devices (CTV -> Web Browser) is saved.
  // Should: Web Browser. Today: still CTV, although the app says it saved.
  test("F-04 · changing a campaign's devices is persisted", knownBug("F-04"), async ({ page, seedCampaign }) => {
    expectBug("F-04: MockDb.updateCampaign always keeps the existing devices");

    const { id } = await seedCampaign({ devices: ["CTV"] });
    const form = await CampaignForm.gotoEdit(page, id);
    await form.setMultiSelect("Devices", ["Web Browser"]);
    await form.submit();
    await new CampaignsPage(page).expectLoaded(); // UI reports success...

    expect((await (await CampaignForm.gotoEdit(page, id)).read()).devices).toEqual(["Web Browser"]); // ...but was it saved?
  });
});

test.describe("F-05 · Create page is not protected", () => {
  // Checks: a visitor who is NOT logged in can't open the create-campaign page.
  // Should: redirect to /login. Today: the form opens (and loses input on submit).
  test("anonymous visitor is redirected to login from /customer/campaigns/create", knownBug("F-05"), async ({ page }) => {
    expectBug("F-05: the create page never calls assertSession()");

    await page.goto("/customer/campaigns/create");
    await expect(page).toHaveURL(/\/login$/);
  });
});

/* ---- Additional observations (appendix of FINDINGS.md) ---- */

test.describe("Additional observations", () => {
  // Checks: the password is case-sensitive ("TEST123" must not work for "Test123").
  // Should: login error. Today: it logs in.
  test("A-1 · password check is case-sensitive", knownBug("A-1"), async ({ page }) => {
    expectBug("A-1: MockAuthService lower-cases both passwords before comparing");

    const login = new LoginPage(page);
    await login.goto();
    await login.login(USERS.customerOne.username, USERS.customerOne.password.toUpperCase());
    await expect(login.error).toHaveText("Username or password is incorrect.");
  });

  test.describe(() => {
    test.use({ storageState: USERS.customerOne.storageState });

    // Checks: a budget that isn't a number ("lots of money") is rejected.
    // Should: Budget error. Today: it's accepted.
    test("A-2 · a non-numeric budget is rejected", knownBug("A-2"), async ({ page }) => {
      expectBug("A-2: budget regex /[0-9]*/ is unanchored and matches any string");

      const form = await CampaignForm.gotoCreate(page);
      await form.fill(buildCampaign({ budget: "lots of money" }));
      await form.submit();
      await expect(form.errorFor("Budget")).toBeVisible();
      await expect(page).toHaveURL(/\/create$/);
    });

    // Checks: a valid US ZIP+4 code (80134-1234) is accepted.
    // Should: campaign saved. Today: rejected as "Invalid".
    test("A-3 · a ZIP+4 code (80134-1234) is accepted", knownBug("A-3"), async ({ page }) => {
      expectBug("A-3: zip regex expects 3 digits after the dash instead of 4");

      const form = await CampaignForm.gotoCreate(page);
      const data = buildCampaign({ zipCode: "80134-1234" });
      await form.fill(data);
      await form.submit();
      await new CampaignsPage(page).expectLoaded(); // back on the dashboard = it was saved
    });

    // A-12: geography is never checked against real places (found by manual
    // exploratory testing). One test per field, so each flips on its own when
    // that part is fixed - e.g. Country becoming a dropdown before ZIP checks exist.
    const geography: { field: string; overrides: Partial<CampaignData>; why: string }[] = [
      { field: "Country", overrides: { country: "Florida" }, why: "a US state entered as the country" },
      { field: "State", overrides: { state: "Narnia" }, why: "a state that doesn't exist" },
      { field: "City", overrides: { city: "12345" }, why: "digits instead of a city name" },
      {
        field: "Zip Code",
        overrides: { state: "Florida", city: "Miami", zipCode: "80202" },
        why: "a Colorado ZIP with state Florida",
      },
    ];
    for (const { field, overrides, why } of geography) {
      // Checks: a campaign targeting a place that doesn't exist is rejected.
      // Should: an error on that field. Today: saved with no warning.
      test(`A-12 · ${field} is validated (${why})`, knownBug("A-12"), async ({ page }) => {
        expectBug("A-12: country/state/city only need to be non-empty; the ZIP is never checked against the state");

        const form = await CampaignForm.gotoCreate(page);
        await form.fill(buildCampaign(overrides)); // valid campaign except this one field
        await form.submit();
        await expect(form.errorFor(field)).toBeVisible();
        await expect(page).toHaveURL(/\/create$/); // still on the form = not saved
      });
    }
  });
});
