import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright configuration for the JamLoop SDET challenge.
 *
 * Key decisions (see README "Test architecture"):
 *  - The app is served as a production build (`next start`), not `next dev`.
 *    Prod builds are faster, closer to what users run, and don't JIT-compile
 *    pages on first hit (a major source of flaky timeouts in dev mode).
 *  - `--no-lint` is required because `pnpm build` currently fails ESLint
 *    (see docs/FINDINGS.md, F-01). We test the app as it ships; we don't patch it.
 *  - Authentication happens once per user in the `setup` project and is reused
 *    via storageState, so specs start already-logged-in.
 */
// Where the app runs. Set BASE_URL to test a deployed site instead of localhost.
const PORT = Number(process.env.PORT ?? 3000);
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests", // where test files live
  fullyParallel: true, // run tests in parallel, even ones in the same file
  forbidOnly: !!process.env.CI, // in CI, fail if someone left a test.only() in the code
  retries: process.env.CI ? 1 : 0, // retry once in CI only; a pass-on-retry is reported as "flaky"
  // The app under test is ONE Node process. Measured locally (16 cores):
  // 8 workers 120s vs 4 workers 127s for the same run - near-identical
  // throughput, but 8 saturates the server (a page load once took 22s and
  // timed tests out). 4 keeps headroom; CI's 2-core runners use 2.
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000, // max 30s per test
  expect: { timeout: 7_000 }, // each expect() keeps retrying for up to 7s

  // Output formats: console list + HTML report; CI also writes JUnit XML.
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ["junit", { outputFile: "test-results/junit.xml" }]]
    : [["list"], ["html", { open: "never" }]],

  use: {
    baseURL: BASE_URL, // lets tests write page.goto("/login")
    trace: "retain-on-failure", // keep a step-by-step trace only for failed tests
    screenshot: "only-on-failure",
    video: "retain-on-failure", // ...plus a screenshot and video of what went wrong
    // Pin locale so the MUI date pickers always render MM/DD/YYYY.
    locale: "en-US",
  },

  // "Projects" = named test runs. setup logs in first; the others depend on it.
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium", // the full suite in Chrome's engine
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["setup"],
    },
    {
      // Cross-browser coverage where it matters most: the critical path in
      // Safari's engine. WebKit exposed the hydration race (FINDINGS A-10)
      // that Chromium's speed hides.
      name: "webkit-smoke",
      use: { ...devices["Desktop Safari"] },
      grep: /@smoke/, // only tests tagged @smoke
      dependencies: ["setup"],
    },
  ],

  // Playwright builds and starts the app itself, then waits until it responds.
  // Locally it reuses a server that is already running on the port.
  webServer: BASE_URL.includes("localhost")
    ? {
        command: `npx next build --no-lint && npx next start -p ${PORT}`,
        url: BASE_URL,
        reuseExistingServer: !process.env.CI,
        timeout: 240_000,
      }
    : undefined,
});
