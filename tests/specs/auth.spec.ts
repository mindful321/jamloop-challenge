import { test, expect } from "../support/fixtures";
import { USERS } from "../support/data";

/*
 * Workflow: Authentication & session lifecycle.
 * Why: every other workflow sits behind login, and a session bug is either a
 * total outage (nobody can log in) or a security incident (wrong people can).
 */
test.describe("Authentication", { tag: "@regression" }, () => {
  test("customer can sign in and lands on their campaigns dashboard", { tag: "@smoke" }, async ({
    loginPage,
    campaignsPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(USERS.customerOne.username, USERS.customerOne.password);

    await campaignsPage.expectLoaded();
    await expect(campaignsPage.logoutButton).toBeVisible();
  });

  const invalidCredentials = [
    { case: "wrong password", username: USERS.customerOne.username, password: "Wrong999" },
    { case: "unknown user", username: "nobody@test.com", password: "Test123" },
  ];
  for (const { case: name, username, password } of invalidCredentials) {
    test(`sign-in is rejected for ${name} with a non-revealing message`, async ({ page, loginPage }) => {
      await loginPage.goto();
      await loginPage.login(username, password);

      // Same message for both cases: the UI must not reveal which accounts exist.
      await expect(loginPage.error).toHaveText("Username or password is incorrect.");
      await expect(page).toHaveURL(/\/login$/);
    });
  }

  test("client-side validation blocks an empty / malformed submission", async ({ page, loginPage }) => {
    await loginPage.goto();
    await loginPage.submit.click();
    await expect(loginPage.form.getByText("Username is required.")).toBeVisible();
    await expect(loginPage.form.getByText("Password is required.")).toBeVisible();

    await loginPage.username.fill("not-an-email");
    await loginPage.submit.click();
    await expect(loginPage.form.getByText("Username must be a valid email.")).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  // /customer/campaigns/create is deliberately absent: it is NOT protected
  // (finding F-05) and is covered by tests/known-bugs.
  for (const path of ["/customer/campaigns", "/customer/campaigns/1"]) {
    test(`anonymous visitor is redirected to login from ${path}`, { tag: "@smoke" }, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login$/);
    });
  }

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

    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === "SESSION_TOKEN")).toBeUndefined();

    await page.goto("/customer/campaigns");
    await expect(page).toHaveURL(/\/login$/);
  });
});
