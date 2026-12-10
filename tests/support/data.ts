import dayjs from "dayjs";
import path from "node:path";

/**
 * The two test accounts hard-coded in the app (src/lib/mock-db.ts), the
 * campaigns each one owns, and where auth.setup.ts saves each one's login.
 */
export const USERS = {
  customerOne: {
    username: "1@test.com",
    password: "Test123",
    ownCampaigns: ["Campaign One", "Campaign Two", "Campaign Five"],
    storageState: path.join(__dirname, "..", ".auth", "customer-one.json"),
  },
  customerTwo: {
    username: "2@test.com",
    password: "Test123",
    ownCampaigns: ["Campaign Three", "Campaign Four"],
    storageState: path.join(__dirname, "..", ".auth", "customer-two.json"),
  },
} as const; // `as const` = read-only, exact values (TypeScript only)

/** Either "customerOne" or "customerTwo" - the keys of USERS. */
export type UserKey = keyof typeof USERS;

/** The shape of one campaign as the tests fill and read it (Python: a TypedDict). */
export interface CampaignData {
  name: string;
  budget: string;
  /** MM/DD/YYYY, as typed into the MUI date picker (en-US locale). */
  startDate: string;
  endDate: string;
  publishers: string[];
  devices: string[];
  gender: "Male" | "Female" | "Any";
  ages: string[];
  country: string;
  state: string;
  city: string;
  zipCode: string;
}

/** Formats a date the way the date picker displays it, e.g. 01/15/2027. */
export const formatPickerDate = (d: dayjs.Dayjs) => d.format("MM/DD/YYYY");

/**
 * The app stores everything in a single in-memory DB shared by every test
 * worker and every run against a reused server. There is no reset endpoint,
 * so isolation comes from unique, self-describing names rather than cleanup.
 */
export function uniqueName(prefix = "E2E") {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix} ${Date.now().toString(36)}-${rand}`;
}

/**
 * Builds a valid campaign with a unique name. Pass `overrides` to change any
 * field, e.g. buildCampaign({ zipCode: "ABCDE" }) for a negative test.
 * Dates are in the future because the date pickers don't allow past dates.
 */
export function buildCampaign(overrides: Partial<CampaignData> = {}): CampaignData {
  return {
    name: uniqueName(),
    budget: "2500",
    startDate: formatPickerDate(dayjs().add(7, "day")),
    endDate: formatPickerDate(dayjs().add(37, "day")),
    publishers: ["Hulu", "TLC"],
    devices: ["CTV", "Mobile Device"],
    gender: "Female",
    ages: ["20 yrs - 35 yrs", "36 yrs - 50 yrs"],
    country: "United States",
    state: "Colorado",
    city: "Denver",
    zipCode: "80202",
    ...overrides, // anything passed in replaces the default above
  };
}
