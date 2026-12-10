#!/usr/bin/env node
/**
 * "Who tests the tests?" - a small, purpose-built mutation test for the E2E suite.
 *
 * For each mutant below we:
 *   1. copy the app into a throwaway working directory (your source is never touched),
 *   2. inject ONE realistic regression into the copy,
 *   3. build + serve it on a separate port and run the regression suite against it,
 *   4. record whether any test failed ("killed") or everything stayed green ("survived").
 *
 * A survived mutant is a concrete, demonstrable gap in the suite.
 * A baseline (no mutation) run goes first: if it isn't green, results are meaningless.
 *
 * Usage:  node scripts/mutation-test.mjs            (all mutants)
 *         node scripts/mutation-test.mjs M2 M5      (a subset)
 */
import { createHarness, retryNote } from "./lib/harness.mjs";

const harness = createHarness({
  name: "jamloop-mutation",
  resultsDir: "mutation-results",
  port: process.env.MUTATION_PORT ?? 3100,
});
// Which tests to run: the regression suite (everything except known-bug and a11y tests).
const SUITE = ["--grep-invert", "@known-bug|@a11y"];

/** Each mutant is a regression a real developer could plausibly ship. */
const MUTANTS = [
  {
    id: "M1",
    risk: "Tenant data leak",
    description: "Campaign list stops filtering by owner",
    file: "src/lib/mock-db.ts",
    find: /\(campaign\) => campaign\.userId === userId/,
    replace: "(campaign) => !!campaign",
  },
  {
    id: "M2",
    risk: "Auth bypass",
    description: "Login accepts any password for a known user",
    file: "src/lib/mock-auth-service.ts",
    find: /if \(user\.password\.toLowerCase\(\) !== password\.toLowerCase\(\)\)/,
    replace: "if (false)",
  },
  {
    id: "M3",
    risk: "Silent data loss",
    description: "Create reports success but never stores the campaign",
    file: "src/lib/mock-db.ts",
    find: /this\.campaignsTable\.push\(\{/,
    replace: "void ({",
  },
  {
    id: "M4",
    risk: "Silent data loss",
    description: "Edit reports success but ignores the submitted values",
    file: "src/lib/mock-db.ts",
    find: /\.\.\.existing,(\r?\n\s*)\.\.\.campaign,/,
    replace: "...existing,",
  },
  {
    id: "M5",
    risk: "Auth bypass",
    description: "Anonymous visitors are redirected to the home page instead of login",
    file: "src/utils/auth.ts",
    find: /redirect\("\/login"\);/,
    replace: 'redirect("/");',
  },
  {
    id: "M6",
    risk: "Session not ended",
    description: "Logout no longer clears the session cookie",
    file: "src/actions/logout-action.ts",
    find: /cookiesStore\.delete\(SESSION_TOKEN_COOKIE_NAME\);/,
    replace: "/* delete removed */",
  },
  {
    id: "M7",
    risk: "Invalid campaign",
    description: "End-before-start validation removed",
    file: "src/types/campaign.ts",
    find: /data\.endDate > data\.startDate/,
    replace: "true",
  },
  {
    id: "M8",
    risk: "Invalid campaign",
    description: "Required-text-field validation removed",
    file: "src/utils/validation.ts",
    find: /\.trim\(\)\.min\(1, required\(name\)\)/,
    replace: ".trim()",
  },
  {
    id: "M9",
    risk: "Invalid campaign",
    description: "Zip code format validation removed",
    file: "src/types/target-geography.ts",
    find: /\.regex\(\/\^\[0-9\]\{5\}\(\?:-\[0-9\]\{3\}\)\?\$\/\)/,
    replace: "",
  },
  {
    id: "M10",
    risk: "Wrong data shown",
    description: "Dashboard shows the wrong devices column",
    file: "src/app/customer/campaigns/page.tsx",
    find: /\{row\.devices\.join\(", "\)\}/,
    replace: '{row.publishers.join(", ")}',
  },
];

function main() {
  // Optional: run only some mutants, e.g. `node scripts/mutation-test.mjs M2 M5`.
  const only = process.argv.slice(2);
  const mutants = only.length ? MUTANTS.filter((m) => only.includes(m.id)) : MUTANTS;

  console.log(`Preparing working copy in ${harness.WORK}`);
  harness.prepareWorkdir();

  // Step 1: the unmodified app must pass, or the results below mean nothing.
  console.log("Baseline (no mutation)...");
  const baseline = harness.run("baseline", SUITE);
  if (baseline.error || baseline.unexpected.length) {
    console.error("Baseline is not green - fix the suite before mutation testing.", baseline);
    process.exit(2);
  }
  console.log(`  green (${baseline.stats.expected} tests, ${baseline.seconds}s)`);

  // Step 2: for each mutant - fresh copy, plant ONE bug, run the suite.
  // Any test failing = KILLED (caught). All passing = SURVIVED (a gap).
  const rows = [];
  for (const m of mutants) {
    harness.resetSrc();
    harness.applyEdits(m.id, [m]);
    process.stdout.write(`${m.id} ${m.description} ... `);
    const r = harness.run(m.id, SUITE);
    const killedBy = [...new Set((r.unexpected ?? []).map((t) => t.title))];
    const status = r.error ? "ERROR" : killedBy.length ? "KILLED" : "SURVIVED";
    console.log(`${status} (${r.seconds}s)${r.attempts > 1 ? ` after ${r.attempts} build attempts` : ""}`);
    rows.push({ ...m, status, killedBy, error: r.error, attempts: r.attempts });
  }

  // Step 3: write the score and the table to mutation-results/report.md.
  const killed = rows.filter((r) => r.status === "KILLED").length;
  const score = Math.round((killed / rows.length) * 100);
  const result = (r) => (r.status === "KILLED" ? "✅ killed" : r.status === "SURVIVED" ? "❌ survived" : "⚠️ error");
  const caughtBy = (r) =>
    r.killedBy.length
      ? r.killedBy.slice(0, 3).map((t) => `"${t}"`).join("<br>") +
        (r.killedBy.length > 3 ? `<br>+${r.killedBy.length - 3} more` : "")
      : "-";

  harness.writeReport(
    [
      "# Mutation test report",
      "",
      `Generated ${new Date().toISOString()} by \`node scripts/mutation-test.mjs\`.`,
      `Suite under test: regression specs (\`--grep-invert "@known-bug|@a11y"\`), ${baseline.stats.expected} tests, baseline green.`,
      "",
      `**Mutation score: ${killed}/${rows.length} (${score}%)**`,
      "",
      "| ID | Risk | Injected regression | Result | Caught by |",
      "|----|------|---------------------|--------|-----------|",
      ...rows.map((r) => `| ${r.id} | ${r.risk} | ${r.description} (\`${r.file}\`) | ${result(r)} | ${caughtBy(r)} |`),
      "",
      ...retryNote(rows),
    ].join("\n"),
  );
  console.log(`\nMutation score ${killed}/${rows.length} (${score}%) - report: mutation-results/report.md`);

  harness.removeWorkdir();
  process.exit(rows.some((r) => r.status !== "KILLED") ? 1 : 0);
}

main();
