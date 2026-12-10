import { expect, type Locator, type Page } from "@playwright/test";
import type { CampaignData } from "./data";

/*
 * Page objects. Locator strategy, in order of preference:
 *   1. Accessible role + name (getByRole / getByLabel) - resilient, and doubles
 *      as a lightweight a11y check: if a test can't find a control by its
 *      label, neither can a screen reader.
 *   2. Stable ids the app already renders (#login-form, #create-campaign-form).
 *   3. MUI class names - only where the app gives us nothing else (chip labels,
 *      helper text). These are documented as a testability gap in FINDINGS.md.
 * There are no data-testid attributes in the app.
 */

/**
 * Next.js server-renders the forms, then React hydrates them. Input typed
 * before hydration finishes is silently discarded (finding A-10) - Chromium is
 * usually fast enough to hide this, WebKit is not.
 *
 * The app exposes no "hydrated" signal. An earlier version waited for
 * `networkidle`, but under parallel load the network goes quiet BEFORE React
 * finishes hydrating (a real flake, caught by --repeat-each). React attaches
 * `__reactProps$<id>` to every DOM node it hydrates, so we wait for exactly
 * that on the form's first input: its event handlers are now live.
 */
export async function waitForHydration(page: Page, formSelector: string) {
  await page.waitForFunction((selector) => {
    const input = document.querySelector(`${selector} input`);
    return !!input && Object.keys(input).some((key) => key.startsWith("__reactProps"));
  }, formSelector);
}

export class LoginPage {
  readonly form: Locator;
  readonly username: Locator;
  readonly password: Locator;
  readonly submit: Locator;
  readonly error: Locator;

  constructor(private readonly page: Page) {
    this.form = page.locator("#login-form");
    this.username = this.form.getByLabel("Username");
    this.password = this.form.getByLabel("Password");
    // Scoped to the form: the header also renders a "Sign In" button.
    this.submit = this.form.getByRole("button", { name: "Sign In" });
    this.error = this.form.locator(".MuiFormHelperText-root.Mui-error");
  }

  async goto() {
    await this.page.goto("/login");
    await expect(this.page.getByRole("heading", { name: "Welcome back!" })).toBeVisible();
    await waitForHydration(this.page, "#login-form");
  }

  async login(username: string, password: string) {
    await this.username.fill(username);
    await this.password.fill(password);
    await this.submit.click();
  }
}

export class CampaignsPage {
  readonly heading: Locator;
  readonly table: Locator;
  readonly createButton: Locator;
  readonly logoutButton: Locator;

  constructor(private readonly page: Page) {
    this.heading = page.getByRole("heading", { name: "Campaigns", exact: true });
    this.table = page.getByRole("table", { name: "Campaigns Table" });
    this.createButton = page.getByRole("button", { name: "Create Campaign" });
    this.logoutButton = page.getByRole("button", { name: "Log Out" });
  }

  async goto() {
    await this.page.goto("/customer/campaigns");
    await expect(this.heading).toBeVisible();
  }

  async expectLoaded() {
    await expect(this.page).toHaveURL(/\/customer\/campaigns$/);
    await expect(this.heading).toBeVisible();
  }

  campaignLinks() {
    return this.table.getByRole("link");
  }

  async campaignNames() {
    return this.campaignLinks().allTextContents();
  }

  row(name: string) {
    return this.table
      .getByRole("row")
      .filter({ has: this.page.getByRole("link", { name, exact: true }) });
  }

  /** Reads a table row into named columns (header order from the app). */
  async readRow(name: string) {
    const cells = await this.row(name).getByRole("cell").allTextContents();
    const [campaign, startDate, endDate, country, publishers, devices] = cells;
    return { campaign, startDate, endDate, country, publishers, devices };
  }

  async open(name: string) {
    await this.table.getByRole("link", { name, exact: true }).click();
    await expect(this.page.getByRole("heading", { name: "Edit campaign" })).toBeVisible();
  }
}

/** Shared by the create and edit pages (both render BaseCampaignForm). */
export class CampaignForm {
  readonly root: Locator;

  constructor(
    private readonly page: Page,
    formId: "create-campaign-form" | "update-campaign-form",
  ) {
    this.root = page.locator(`#${formId}`);
  }

  static async gotoCreate(page: Page) {
    await page.goto("/customer/campaigns/create");
    await expect(page.getByRole("heading", { name: "Create a new campaign" })).toBeVisible();
    await waitForHydration(page, "#create-campaign-form");
    return new CampaignForm(page, "create-campaign-form");
  }

  static async gotoEdit(page: Page, id: string) {
    await page.goto(`/customer/campaigns/${id}`);
    await expect(page.getByRole("heading", { name: "Edit campaign" })).toBeVisible();
    await waitForHydration(page, "#update-campaign-form");
    return new CampaignForm(page, "update-campaign-form");
  }

  /** For an edit page that is already loaded and hydrated (e.g. reached by a client-side link). */
  static forEdit(page: Page) {
    return new CampaignForm(page, "update-campaign-form");
  }

  field(label: string) {
    return this.root.getByLabel(label, { exact: true });
  }

  /**
   * MUI's single Select is labelled by `[labelId, selectId]`, so its accessible
   * name is "<label> <current value>" (e.g. "Gender Any"). Match on the prefix.
   */
  combobox(label: string) {
    return this.root.getByRole("combobox", { name: new RegExp(`^${label}\\b`) });
  }

  get submitButton() {
    return this.root.getByRole("button", { name: /Create Campaign|Save Campaign/ });
  }

  /** Helper/error text rendered under a given field. */
  errorFor(label: string) {
    return this.root
      .locator(".MuiFormControl-root")
      .filter({ has: this.page.getByLabel(label, { exact: true }) })
      .locator(".Mui-error.MuiFormHelperText-root");
  }

  get formError() {
    // FormError renders a bare helper text as a direct child of the grid.
    return this.root.locator(".MuiGrid2-container > .MuiFormHelperText-root.Mui-error");
  }

  /** MUI date fields are sectioned inputs: select all, then type digits. */
  async setDate(label: "Start Date" | "End Date", mmddyyyy: string) {
    const input = this.field(label);
    await input.click();
    await input.press("ControlOrMeta+a");
    await input.pressSequentially(mmddyyyy.replace(/\D/g, ""));
    await expect(input).toHaveValue(mmddyyyy);
  }

  /** Makes a multi-select's selection exactly equal to `values`. */
  async setMultiSelect(label: string, values: string[]) {
    await this.combobox(label).click();
    const listbox = this.page.getByRole("listbox");
    await expect(listbox).toBeVisible();
    // Read every option's state in ONE round trip (was 2 per option), then
    // click only the ones that need toggling. Clicking an option doesn't close
    // a multi-select or reorder it, so indexes stay valid.
    const options = listbox.getByRole("option");
    const states = await options.evaluateAll((els) =>
      els.map((el) => ({
        name: el.textContent?.trim() ?? "",
        selected: el.getAttribute("aria-selected") === "true",
      })),
    );
    for (const [i, { name, selected }] of states.entries()) {
      if (selected !== values.includes(name)) await options.nth(i).click();
    }
    await this.page.keyboard.press("Escape");
    await expect(listbox).toBeHidden();
  }

  async setSelect(label: string, value: string) {
    await this.combobox(label).click();
    await this.page.getByRole("option", { name: value, exact: true }).click();
    await expect(this.combobox(label)).toHaveText(value);
  }

  async fill(data: Partial<CampaignData>) {
    if (data.name !== undefined) await this.field("Name").fill(data.name);
    if (data.budget !== undefined) await this.field("Budget").fill(data.budget);
    if (data.startDate) await this.setDate("Start Date", data.startDate);
    if (data.endDate) await this.setDate("End Date", data.endDate);
    if (data.publishers) await this.setMultiSelect("Publishers", data.publishers);
    if (data.devices) await this.setMultiSelect("Devices", data.devices);
    if (data.gender) await this.setSelect("Gender", data.gender);
    if (data.ages) await this.setMultiSelect("Ages", data.ages);
    if (data.country !== undefined) await this.field("Country").fill(data.country);
    if (data.state !== undefined) await this.field("State").fill(data.state);
    if (data.city !== undefined) await this.field("City").fill(data.city);
    if (data.zipCode !== undefined) await this.field("Zip Code").fill(data.zipCode);
  }

  async submit() {
    await this.submitButton.click();
  }

  private async chips(label: string) {
    return (await this.combobox(label).locator(".MuiChip-label").allTextContents()).sort();
  }

  /** Reads the whole form back - used to verify what was actually persisted. */
  async read(): Promise<CampaignData> {
    return {
      name: await this.field("Name").inputValue(),
      budget: await this.field("Budget").inputValue(),
      startDate: await this.field("Start Date").inputValue(),
      endDate: await this.field("End Date").inputValue(),
      publishers: await this.chips("Publishers"),
      devices: await this.chips("Devices"),
      gender: ((await this.combobox("Gender").textContent()) ?? "") as CampaignData["gender"],
      ages: await this.chips("Ages"),
      country: await this.field("Country").inputValue(),
      state: await this.field("State").inputValue(),
      city: await this.field("City").inputValue(),
      zipCode: await this.field("Zip Code").inputValue(),
    };
  }
}

/** Normalises CampaignData for comparison with CampaignForm.read(). */
export const sortedLists = (c: CampaignData): CampaignData => ({
  ...c,
  publishers: [...c.publishers].sort(),
  devices: [...c.devices].sort(),
  ages: [...c.ages].sort(),
});
