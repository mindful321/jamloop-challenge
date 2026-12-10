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
const PORT = Number(process.env.PORT ?? 3000);
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // The app under test is ONE Node process. Measured locally (16 cores):
  // 8 workers 120s vs 4 workers 127s for the same run - near-identical
  // throughput, but 8 saturates the server (a page load once took 22s and
  // timed tests out). 4 keeps headroom; CI's 2-core runners use 2.
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000,
  expect: { timeout: 7_000 },

  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ["junit", { outputFile: "test-results/junit.xml" }]]
    : [["list"], ["html", { open: "never" }]],

  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    // Pin locale so the MUI date pickers always render MM/DD/YYYY.
    locale: "en-US",
  },

  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["setup"],
    },
    {
      // Cross-browser coverage where it matters most: the critical path in
      // Safari's engine. WebKit exposed the hydration race (FINDINGS A-10)
      // that Chromium's speed hides.
      name: "webkit-smoke",
      use: { ...devices["Desktop Safari"] },
      grep: /@smoke/,
      dependencies: ["setup"],
    },
  ],

  webServer: BASE_URL.includes("localhost")
    ? {
        command: `npx next build --no-lint && npx next start -p ${PORT}`,
        url: BASE_URL,
        reuseExistingServer: !process.env.CI,
        timeout: 240_000,
      }
    : undefined,
});
