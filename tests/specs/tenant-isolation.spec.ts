import { test, expect } from "../support/fixtures";
import { USERS, type UserKey } from "../support/data";

/*
 * Workflow: Multi-tenant data isolation.
 * Why: JamLoop customers are competing agencies and brands. One customer
 * seeing another's budgets and targeting is a trust-ending incident, and it's
 * a bug class that unit tests on a single component rarely catch.
 *
 * Written as a data-driven matrix so adding a user or role is one line.
 */
const matrix: { viewer: UserKey; other: UserKey }[] = [
  { viewer: "customerOne", other: "customerTwo" },
  { viewer: "customerTwo", other: "customerOne" },
];

// Each pair in the matrix gets its own copy of the tests below (2 pairs x 2 tests = 4).
for (const { viewer, other } of matrix) {
  test.describe(`Tenant isolation as ${viewer}`, { tag: "@regression" }, () => {
    // Start already logged in as the "viewer" customer.
    test.use({ storageState: USERS[viewer].storageState });

    // Checks: the dashboard shows all of the viewer's own campaigns and
    // none of the other customer's.
    test("dashboard lists own seeded campaigns and none belonging to others", { tag: "@smoke" }, async ({
      campaignsPage,
    }) => {
      await campaignsPage.goto();
      const names = await campaignsPage.campaignNames();

      for (const own of USERS[viewer].ownCampaigns) expect(names).toContain(own);
      for (const foreign of USERS[other].ownCampaigns) expect(names).not.toContain(foreign);
    });

    // Checks: a brand-new campaign created by the viewer never shows up on
    // the OTHER customer's dashboard.
    test("a campaign created by this customer is invisible to the other customer", async ({
      seedCampaign,
      browser,
    }) => {
      const { data } = await seedCampaign(); // viewer creates a new campaign

      // Open a second, separate browser session (like another incognito
      // window) logged in as the other customer.
      const otherContext = await browser.newContext({ storageState: USERS[other].storageState });
      const otherPage = await otherContext.newPage();
      await otherPage.goto("/customer/campaigns");
      await expect(otherPage.getByRole("table", { name: "Campaigns Table" })).toBeVisible();
      await expect(otherPage.getByRole("link", { name: data.name })).toHaveCount(0); // must appear 0 times
      await otherContext.close();
    });
  });
}
