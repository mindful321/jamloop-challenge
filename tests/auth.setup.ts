import fs from "node:fs";
import { test as setup, expect } from "@playwright/test";
import { USERS } from "./support/data";
import { LoginPage } from "./support/pages";

/*
 * Logs each seeded customer in through the real UI once, then saves the
 * session cookie to disk. Specs reuse it via `test.use({ storageState })`,
 * so only the auth specs pay the cost of the login form.
 */
// One setup step per user (customerOne, customerTwo).
for (const [key, user] of Object.entries(USERS)) {
  // Checks: the user can log in; then saves their session for other tests.
  setup(`authenticate ${key}`, async ({ page, baseURL }) => {
    const login = new LoginPage(page);
    await login.goto();
    await login.login(user.username, user.password);
    await expect(page).toHaveURL(/\/customer\/campaigns$/); // login worked
    await page.context().storageState({ path: user.storageState }); // save cookies to a JSON file
    if (baseURL?.startsWith("http:")) relaxSecureCookies(user.storageState);
  });
}

/*
 * The app sets SESSION_TOKEN with `Secure`. Browsers allow that on
 * http://localhost when the *server* sets it, but when Playwright re-injects
 * the saved cookie into WebKit over plain http it arrives as SameSite=None and
 * is never sent - every storageState test is silently logged out. For plain
 * http targets only, store the cookie as non-Secure/Lax. The server reads only
 * the cookie value, so app behaviour is unchanged. (HTTPS targets untouched.)
 */
function relaxSecureCookies(file: string) {
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const c of state.cookies) {
    c.secure = false;
    c.sameSite = "Lax";
  }
  fs.writeFileSync(file, JSON.stringify(state, null, 2));
}
