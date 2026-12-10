// `test` and `expect` come from our fixtures file (not straight from Playwright),
// so every test can ask for `loginPage`, `campaignsPage` and `seedCampaign`.
import { test, expect } from "../support/fixtures";
import { USERS } from "../support/data";

/*
 * Workflow: Authentication & session lifecycle.
 * Why: every other workflow sits behind login, and a session bug is either a
 * total outage (nobody can log in) or a security incident (wrong people can).
 */
// Group of login/session tests. Tag @regression = part of the full suite.
// These tests start logged OUT (no storageState), because they test login itself.
test.describe("Authentication", { tag: "@regression" }, () => {
  // Checks: a valid user can log in and reaches their campaigns dashboard.
  test("customer can sign in and lands on their campaigns dashboard", { tag: "@smoke" }, async ({
    loginPage,
    campaignsPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(USERS.customerOne.username, USERS.customerOne.password);

    await campaignsPage.expectLoaded(); // URL is /customer/campaigns and the heading shows
    await expect(campaignsPage.logoutButton).toBeVisible(); // proof we're logged in
  });

  // Test data for the loop below: one test is generated per entry
  // (same idea as @pytest.mark.parametrize).
  const invalidCredentials = [
    { case: "wrong password", username: USERS.customerOne.username, password: "Wrong999" },
    { case: "unknown user", username: "nobody@test.com", password: "Test123" },
  ];
  for (const { case: name, username, password } of invalidCredentials) {
    // Checks: a wrong password AND an unknown email both fail with the SAME
    // generic message, so attackers can't learn which emails have accounts.
    test(`sign-in is rejected for ${name} with a non-revealing message`, async ({ page, loginPage }) => {
      await loginPage.goto();
      await loginPage.login(username, password);

      // Same message for both cases: the UI must not reveal which accounts exist.
      await expect(loginPage.error).toHaveText("Username or password is incorrect.");
      await expect(page).toHaveURL(/\/login$/);
    });
  }

  // Checks: the login form's own validation - empty fields and a non-email
  // username show the right messages, and nothing is submitted.
  test("client-side validation blocks an empty / malformed submission", async ({ page, loginPage }) => {
    await loginPage.goto();
    await loginPage.submit.click(); // submit with both fields empty
    await expect(loginPage.form.getByText("Username is required.")).toBeVisible();
    await expect(loginPage.form.getByText("Password is required.")).toBeVisible();

    await loginPage.username.fill("not-an-email");
    await loginPage.submit.click();
    await expect(loginPage.form.getByText("Username must be a valid email.")).toBeVisible();
    await expect(page).toHaveURL(/\/login$/); // still on login = nothing was submitted
  });

  // /customer/campaigns/create is deliberately absent: it is NOT protected
  // (finding F-05) and is covered by tests/known-bugs.
  for (const path of ["/customer/campaigns", "/customer/campaigns/1"]) {
    // Checks: someone who is NOT logged in is sent to /login instead of
    // seeing a protected page. One test is generated per path.
    test(`anonymous visitor is redirected to login from ${path}`, { tag: "@smoke" }, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login$/);
    });
  }

  // Checks: Log Out really ends the session - the UI switches back, the
  // session cookie is deleted, and protected pages redirect to login again.
  test("logging out ends the session - protected pages are no longer reachable", { tag: "@smoke" }, async ({
    page,
    loginPage,
    campaignsPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(USERS.customerTwo.username, USERS.customerTwo.password);
    await campaignsPage.expectLoaded();

    await campaignsPage.logoutButton.click();
    await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
    await expect(campaignsPage.logoutButton).toBeHidden();

    // Look inside the browser's cookie jar: the session cookie must be gone.
    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === "SESSION_TOKEN")).toBeUndefined();

    // Final proof: a protected page now redirects to login.
    await page.goto("/customer/campaigns");
    await expect(page).toHaveURL(/\/login$/);
  });
});
