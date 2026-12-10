import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "../support/fixtures";
import { USERS } from "../support/data";

/*
 * Automated accessibility scan (WCAG 2.1 A/AA) of each key page.
 *
 * Gate on serious/critical violations only: axe's minor/moderate rules are
 * noisier, and a gate that is always red gets ignored. Every violation is
 * still attached to the HTML report for triage.
 */
const pages = [
  { name: "login", path: "/login", auth: undefined },
  { name: "campaigns dashboard", path: "/customer/campaigns", auth: USERS.customerOne.storageState },
  { name: "create campaign", path: "/customer/campaigns/create", auth: USERS.customerOne.storageState },
  { name: "edit campaign", path: "/customer/campaigns/1", auth: USERS.customerOne.storageState },
];

// One test is generated per page in the list above (4 tests).
for (const { name, path, auth } of pages) {
  test.describe(`Accessibility · ${name}`, { tag: ["@a11y", "@regression"] }, () => {
    if (auth) test.use({ storageState: auth }); // logged-in pages start logged in

    // Checks: the page has no serious or critical accessibility problems
    // under the WCAG 2.1 A/AA rules (scanned by axe-core).
    test(`${name} has no serious or critical WCAG A/AA violations`, async ({ page }, testInfo) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle"); // let the page finish loading before scanning

      // Run the axe-core scanner on the page, limited to WCAG 2.1 A and AA rules.
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();

      // Save the full results in the HTML report, so even non-blocking issues can be reviewed.
      await testInfo.attach("axe-results.json", {
        body: JSON.stringify(results.violations, null, 2),
        contentType: "application/json",
      });

      // Fail only on serious/critical problems; the message lists each one.
      const blocking = results.violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.impact}: ${v.id} (${v.nodes.length} nodes) - ${v.help}`);
      expect(blocking, blocking.join("\n")).toEqual([]);
    });
  });
}
