import dayjs from "dayjs";
import path from "node:path";

/** Seeded accounts from src/lib/mock-db.ts. */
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
} as const;

export type UserKey = keyof typeof USERS;

/** Seeded campaign ids, used for URL-level (direct navigation) checks. */
export const SEED_CAMPAIGN_IDS = {
  customerOne: ["1", "2", "5"],
  customerTwo: ["3", "4"],
} as const;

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

/** Builds a valid campaign. Future dates avoid the pickers' `disablePast`. */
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
    ...overrides,
  };
}
