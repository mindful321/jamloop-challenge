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
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORK = path.join(os.tmpdir(), "jamloop-mutation");
const RESULTS = path.join(ROOT, "mutation-results");
const PORT = process.env.MUTATION_PORT ?? "3100";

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

const COPY = ["src", "public", "tests", "package.json", "next.config.ts", "tsconfig.json",
  "postcss.config.mjs", "playwright.config.ts", "eslint.config.mjs"];

/**
 * Removes the working copy. The node_modules junction is unlinked FIRST so a
 * recursive delete can never walk through it into the real install.
 */
function removeWorkdir() {
  const link = path.join(WORK, "node_modules");
  try {
    if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link);
  } catch {
    /* no link present */
  }
  if (fs.existsSync(link)) throw new Error(`Refusing to delete ${WORK}: node_modules is not a link`);
  fs.rmSync(WORK, { recursive: true, force: true });
}

function prepareWorkdir() {
  removeWorkdir();
  fs.mkdirSync(WORK, { recursive: true });
  for (const entry of COPY) {
    fs.cpSync(path.join(ROOT, entry), path.join(WORK, entry), {
      recursive: true,
      filter: (src) => !src.includes(`${path.sep}.auth`),
    });
  }
  // Re-use the real install instead of reinstalling (a junction needs no admin rights on Windows).
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(WORK, "node_modules"), "junction");
}

function resetSrc() {
  fs.rmSync(path.join(WORK, "src"), { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, "src"), path.join(WORK, "src"), { recursive: true });
  fs.rmSync(path.join(WORK, ".next"), { recursive: true, force: true });
}

function applyMutant(m) {
  const file = path.join(WORK, m.file);
  const before = fs.readFileSync(file, "utf8");
  const matches = before.match(new RegExp(m.find.source, "g")) ?? [];
  if (matches.length !== 1) {
    throw new Error(`${m.id}: expected exactly 1 match in ${m.file}, found ${matches.length} - mutant is stale`);
  }
  fs.writeFileSync(file, before.replace(m.find, m.replace));
}

function runSuite(label) {
  const jsonFile = path.join(RESULTS, `${label}.json`);
  const started = Date.now();
  // Invoke Playwright's CLI with node directly - no shell. (With a shell, the
  // "|" in the grep pattern is parsed as a pipe on Windows.)
  const cli = path.join(WORK, "node_modules", "@playwright", "test", "cli.js");
  const res = spawnSync(
    process.execPath,
    [cli, "test", "--project=chromium", "--grep-invert", "@known-bug|@a11y", "--reporter=json", "--retries=0"],
    {
      cwd: WORK,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, PORT, PLAYWRIGHT_JSON_OUTPUT_NAME: jsonFile, CI: "" },
    },
  );
  const seconds = Math.round((Date.now() - started) / 1000);
  if (!fs.existsSync(jsonFile)) {
    return { error: (res.stderr || res.stdout || "").slice(-2000), seconds };
  }
  const report = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
  const failed = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) if (t.status === "unexpected") failed.push(spec.title);
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  report.suites.forEach(walk);
  // A run where nothing executed (e.g. the mutant broke the build, so the web
  // server never started) must be an ERROR - never counted as "survived".
  const ran = report.stats.expected + report.stats.unexpected + report.stats.flaky;
  if (report.errors?.length || ran === 0) {
    const msg = (report.errors ?? []).map((e) => e.message?.split(/\r?\n/)[0]).join("; ");
    // Keep the web server's own output so a failed build/start is diagnosable.
    fs.writeFileSync(path.join(RESULTS, `${label}.log`), `${res.stdout ?? ""}\n${res.stderr ?? ""}`);
    const transient = /An error occurred in `next\/font`/.test(`${res.stdout}${res.stderr}`);
    return { error: `${msg || "no tests ran"} (see mutation-results/${label}.log)`, seconds, transient };
  }
  return { stats: report.stats, failed: [...new Set(failed)], seconds };
}

/*
 * `next/font/google` downloads Roboto from Google on EVERY build (FINDINGS
 * A-11). Many builds in a row occasionally get a bad response and the build
 * crashes. Retry ONLY that specific, known-transient failure; anything else
 * stays an ERROR. Retries are recorded in the report, not hidden.
 */
function runSuiteWithRetry(label, attempts = 3) {
  let result;
  for (let i = 1; i <= attempts; i++) {
    result = runSuite(label);
    result.attempts = i;
    if (!result.transient) break;
    process.stdout.write(`(font download failed, retry ${i}/${attempts - 1}) `);
  }
  return result;
}

function main() {
  const only = process.argv.slice(2);
  const mutants = only.length ? MUTANTS.filter((m) => only.includes(m.id)) : MUTANTS;
  fs.mkdirSync(RESULTS, { recursive: true });

  console.log(`Preparing working copy in ${WORK}`);
  prepareWorkdir();

  console.log("Baseline (no mutation)...");
  const baseline = runSuiteWithRetry("baseline");
  if (baseline.error || baseline.failed.length) {
    console.error("Baseline is not green - fix the suite before mutation testing.", baseline);
    process.exit(2);
  }
  console.log(`  green (${baseline.stats.expected} tests, ${baseline.seconds}s)`);

  const rows = [];
  for (const m of mutants) {
    resetSrc();
    applyMutant(m);
    process.stdout.write(`${m.id} ${m.description} ... `);
    const r = runSuiteWithRetry(m.id);
    const status = r.error ? "ERROR" : r.failed.length ? "KILLED" : "SURVIVED";
    console.log(`${status} (${r.seconds}s)${r.attempts > 1 ? ` after ${r.attempts} build attempts` : ""}`);
    rows.push({ ...m, status, killedBy: r.failed ?? [], error: r.error, attempts: r.attempts });
  }

  const killed = rows.filter((r) => r.status === "KILLED").length;
  const score = Math.round((killed / rows.length) * 100);
  const md = [
    `# Mutation test report`,
    ``,
    `Generated ${new Date().toISOString()} by \`node scripts/mutation-test.mjs\`.`,
    `Suite under test: regression specs (\`--grep-invert "@known-bug|@a11y"\`), ${baseline.stats.expected} tests, baseline green.`,
    ``,
    `**Mutation score: ${killed}/${rows.length} (${score}%)**`,
    ``,
    `| ID | Risk | Injected regression | Result | Caught by |`,
    `|----|------|---------------------|--------|-----------|`,
    ...rows.map((r) =>
      `| ${r.id} | ${r.risk} | ${r.description} (\`${r.file}\`) | ${r.status === "KILLED" ? "✅ killed" : r.status === "SURVIVED" ? "❌ survived" : "⚠️ error"} | ${
        r.killedBy.length ? r.killedBy.slice(0, 3).map((t) => `"${t}"`).join("<br>") + (r.killedBy.length > 3 ? `<br>+${r.killedBy.length - 3} more` : "") : "-"
      } |`),
    ``,
    ...(rows.some((r) => r.attempts > 1)
      ? [
          "Build retries for the transient `next/font` download failure (FINDINGS A-11): " +
            rows.filter((r) => r.attempts > 1).map((r) => `${r.id} x${r.attempts}`).join(", ") + ".",
          "",
        ]
      : []),
  ].join("\n");
  fs.writeFileSync(path.join(RESULTS, "report.md"), md);
  console.log(`\nMutation score ${killed}/${rows.length} (${score}%) - report: mutation-results/report.md`);

  removeWorkdir();
  process.exit(rows.some((r) => r.status !== "KILLED") ? 1 : 0);
}

main();
