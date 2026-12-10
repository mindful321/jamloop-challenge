import { test as base, expect } from "@playwright/test";
import { buildCampaign, type CampaignData } from "./data";
import { CampaignForm, CampaignsPage, LoginPage } from "./pages";

export interface SeededCampaign {
  id: string;
  data: CampaignData;
}

/*
 * Custom fixtures - the TypeScript version of pytest fixtures in conftest.py.
 * A test asks for one by name, e.g. `async ({ loginPage }) => ...`, and
 * Playwright builds it fresh for that test. `use(x)` is like `yield x`.
 */
type Fixtures = {
  loginPage: LoginPage;
  campaignsPage: CampaignsPage;
  /**
   * Creates a brand-new campaign through the UI for the logged-in user and
   * returns its data + id. Edit tests use this so they never mutate the shared
   * seed campaigns (the in-memory DB is shared across workers and runs).
   */
  seedCampaign: (overrides?: Partial<CampaignData>) => Promise<SeededCampaign>;
};

export const test = base.extend<Fixtures>({
  // Page objects, built around the test's own browser page.
  loginPage: async ({ page }, use) => use(new LoginPage(page)),
  campaignsPage: async ({ page }, use) => use(new CampaignsPage(page)),

  // Hands the test a FUNCTION it can call (a "factory" fixture), so one test
  // can create as many campaigns as it needs.
  seedCampaign: async ({ page }, use) => {
    await use(async (overrides = {}) => {
      // Create the campaign through the real UI.
      const data = buildCampaign(overrides);
      const form = await CampaignForm.gotoCreate(page);
      await form.fill(data);
      await form.submit();

      // Find it on the dashboard and read its id from the link,
      // e.g. href "/customer/campaigns/7" -> id "7".
      const list = new CampaignsPage(page);
      await list.expectLoaded();
      const link = list.table.getByRole("link", { name: data.name, exact: true });
      await expect(link).toBeVisible();
      const href = await link.getAttribute("href");
      const id = href?.split("/").pop();
      if (!id) throw new Error(`Could not read id for campaign "${data.name}"`);
      return { id, data };
    });
  },
});

export { expect };
