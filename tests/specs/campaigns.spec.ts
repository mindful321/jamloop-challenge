import { test, expect } from "../support/fixtures";
import { USERS, buildCampaign } from "../support/data";
import { CampaignForm, sortedLists } from "../support/pages";

/*
 * Workflow: Campaign lifecycle (create -> list -> open -> edit).
 * Why: this is the product. A customer who can't launch or adjust a campaign
 * can't spend money with us. Assertions read the *whole* record back rather
 * than "a row appeared", because silent data loss is the costliest failure
 * mode for an ad platform (wrong flight dates / devices = wasted spend).
 */
test.describe("Campaign lifecycle", { tag: "@regression" }, () => {
  // Every test in this group starts ALREADY LOGGED IN as customer one,
  // using the cookies saved by tests/auth.setup.ts.
  test.use({ storageState: USERS.customerOne.storageState });

  // Checks: the core flow - create a campaign with every field filled, then
  // confirm the dashboard row AND the saved record match what was typed.
  test("create a campaign: it appears in the list and every field persists", { tag: "@smoke" }, async ({
    page,
    campaignsPage,
  }) => {
    await campaignsPage.goto();
    await campaignsPage.createButton.click();
    await expect(page).toHaveURL(/\/customer\/campaigns\/create$/);

    const data = buildCampaign(); // valid test data with a unique name
    const form = new CampaignForm(page, "create-campaign-form");
    await form.fill(data); // types/selects every field
    await form.submit();

    // List view reflects the new campaign.
    await campaignsPage.expectLoaded();
    const row = await campaignsPage.readRow(data.name);
    expect(row.country).toBe(data.country);
    expect(row.publishers).toBe(data.publishers.join(", "));
    expect(row.devices).toBe(data.devices.join(", "));

    // Detail view holds exactly what the customer entered: read every field
    // back and compare the whole object (sortedLists ignores option order).
    await campaignsPage.open(data.name);
    expect(await CampaignForm.forEdit(page).read()).toEqual(sortedLists(data));
  });

  // Checks: editing saves the changed fields and leaves the other fields
  // untouched. Uses its own fresh campaign so shared seed data is never changed.
  test("edit a campaign's details: changes persist and nothing else changes", async ({
    page,
    seedCampaign,
    campaignsPage,
  }) => {
    const { id, data } = await seedCampaign(); // creates a new campaign, returns its id + data
    const form = await CampaignForm.gotoEdit(page, id);
    const changes = { name: `${data.name} (edited)`, budget: "9999", city: "Boulder" };
    await form.fill(changes);
    await form.submit();
    await campaignsPage.expectLoaded();

    // Reopen the campaign and read what was actually saved.
    await campaignsPage.open(changes.name);
    const persisted = await CampaignForm.forEdit(page).read();
    expect(persisted.name).toBe(changes.name);
    expect(persisted.budget).toBe(changes.budget);
    expect(persisted.city).toBe(changes.city);
    // Untouched fields must survive the round trip. Dates & devices are
    // excluded here: they are known-broken (F-03 / F-04) and covered by
    // executable findings in tests/known-bugs so this test stays a clean signal.
    const expected = sortedLists({ ...data, ...changes });
    for (const field of ["publishers", "gender", "ages", "country", "state", "zipCode"] as const) {
      expect(persisted[field], `${field} should be unchanged`).toEqual(expected[field]);
    }
  });

  // Checks: submitting an empty form shows an error on every required field
  // and does not submit.
  test("required fields are enforced and nothing is created", async ({ page }) => {
    const form = await CampaignForm.gotoCreate(page);
    await form.submit(); // submit without filling anything in

    for (const label of ["Name", "Budget", "Country", "State", "City", "Zip Code"]) {
      await expect(form.errorFor(label), `${label} should show an error`).toBeVisible();
    }
    await expect(form.errorFor("Publishers")).toHaveText("Publishers is required.");
    await expect(form.errorFor("Devices")).toHaveText("Devices is required.");
    await expect(form.errorFor("Ages")).toHaveText("Ages is required.");
    // Still on the create page => the submission never reached the server.
    await expect(page).toHaveURL(/\/create$/);
  });

  // Checks: a campaign that ends before it starts is blocked with a clear message.
  test("end date before start date is rejected", async ({ page }) => {
    const form = await CampaignForm.gotoCreate(page);
    const data = buildCampaign();
    // Copy the valid data but swap the two dates ({ ...data } = copy, like {**data} in Python).
    await form.fill({ ...data, startDate: data.endDate, endDate: data.startDate });
    await form.submit();

    await expect(form.errorFor("End Date")).toHaveText("End date must be on or after start date.");
    await expect(page).toHaveURL(/\/create$/);
  });

  // Checks: a zip code that isn't digits (ABCDE) is rejected.
  test("invalid zip code is rejected", async ({ page }) => {
    const form = await CampaignForm.gotoCreate(page);
    await form.fill(buildCampaign({ zipCode: "ABCDE" }));
    await form.submit();

    await expect(form.errorFor("Zip Code")).toBeVisible();
    await expect(page).toHaveURL(/\/create$/);
  });
});
