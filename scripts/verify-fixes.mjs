#!/usr/bin/env node
/**
 * Fix verification - the mirror image of mutation testing.
 *
 *   Mutation testing asks:   "If I inject a bug, does the suite notice?"
 *   Fix verification asks:   "If I apply my proposed fix, does EXACTLY the
 *                             right test notice - and does nothing else break?"
 *
 * For every finding with an executable reproduction (tests/known-bugs), this
 * script applies the fix proposed in docs/FINDINGS.md to a throwaway copy of
 * the app, runs the whole Chromium suite, and checks:
 *
 *   1. PRECISE  - the only test whose result changes is the known-bug test
 *                 annotated with that finding id (it now reports "expected to
 *                 fail, but passed"). One fix flips one test: no test is
 *                 coupled to the wrong bug.
 *   2. SAFE     - every regression test still passes: the fix doesn't break
 *                 anything else.
 *
 * It also proves the proposed fixes are correct, rather than just plausible.
 * The app source is never modified.
 *
 * Usage:  node scripts/verify-fixes.mjs          (all fixes)
 *         node scripts/verify-fixes.mjs F-03     (a subset)
 */
import fs from "node:fs";
import path from "node:path";
import { createHarness, retryNote, ROOT } from "./lib/harness.mjs";

const harness = createHarness({
  name: "jamloop-fixes",
  resultsDir: "fix-results",
  port: process.env.FIX_PORT ?? 3200,
});
const SUITE = []; // whole Chromium project: regression + known-bugs + a11y

/** The fixes proposed in docs/FINDINGS.md, as minimal source edits. */
const FIXES = [
  {
    id: "F-01",
    description: "Scope campaign reads to the owner",
    edits: [
      {
        file: "src/lib/mock-db.ts",
        find: /\(campaign\) => campaign\.id === id\)/,
        replace: "(campaign) => campaign.id === id && campaign.userId === _userId)",
      },
    ],
  },
  {
    id: "F-02",
    description: "HMAC-sign the session cookie and verify it (constant-time) on every request",
    edits: [
      {
        file: "src/utils/auth.ts",
        find: /import \{ redirect \} from "next\/navigation";/,
        replace: [
          'import { redirect } from "next/navigation";',
          'import { createHmac, timingSafeEqual } from "node:crypto";',
          "",
          'const SESSION_SECRET = process.env.SESSION_SECRET ?? "dev-only-secret";',
          'const sign = (body: string) => createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");',
          "",
          "/** Serialises a session as `<base64url(json)>.<hmac>`. */",
          "export const signSession = (token: SessionToken) => {",
          '  const body = Buffer.from(JSON.stringify(token)).toString("base64url");',
          "  return `${body}.${sign(body)}`;",
          "};",
          "",
          "/** Returns the session only if the signature matches and it hasn't expired. */",
          "const verifySession = (cookie: string): SessionToken | undefined => {",
          '  const [body, mac] = cookie.split(".");',
          "  if (!body || !mac) return undefined;",
          "  const expected = Buffer.from(sign(body));",
          "  const actual = Buffer.from(mac);",
          "  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return undefined;",
          '  const session = JSON.parse(Buffer.from(body, "base64url").toString()) as SessionToken;',
          "  return new Date(session.expires) > new Date() ? session : undefined;",
          "};",
        ].join("\n"),
      },
      {
        file: "src/utils/auth.ts",
        find: /return cookie \? \(JSON\.parse\(cookie\) as SessionToken\) : undefined;/,
        replace: "return cookie ? verifySession(cookie) : undefined;",
      },
      {
        file: "src/features/auth/actions/login-action.ts",
        find: /import \{ SESSION_TOKEN_COOKIE_NAME \} from "@\/utils\/auth";/,
        replace: 'import { SESSION_TOKEN_COOKIE_NAME, signSession } from "@/utils/auth";',
      },
      {
        file: "src/features/auth/actions/login-action.ts",
        find: /JSON\.stringify\(tokenOrError\)/,
        replace: "signSession(tokenOrError)",
      },
    ],
  },
  {
    id: "F-03",
    description: "Stop swapping start and end dates on update",
    edits: [
      {
        file: "src/lib/mock-db.ts",
        find: /startDate: campaign\.endDate \?\? existing\.startDate,(\r?\n\s*)endDate: campaign\.startDate \?\? existing\.endDate,/,
        replace: "startDate: campaign.startDate ?? existing.startDate,$1endDate: campaign.endDate ?? existing.endDate,",
      },
    ],
  },
  {
    id: "F-04",
    description: "Stop overwriting submitted devices with the stored ones",
    edits: [{ file: "src/lib/mock-db.ts", find: /\r?\n\s*devices: existing\.devices,/, replace: "" }],
  },
  {
    id: "F-05",
    description: "Require a session on the create page",
    edits: [
      {
        file: "src/app/customer/campaigns/create/page.tsx",
        find: /import \{ PageContainer \}/,
        replace: 'import { assertSession } from "@/utils/auth";\nimport { PageContainer }',
      },
      {
        file: "src/app/customer/campaigns/create/page.tsx",
        find: /export default function CreateCampaignPage\(\) \{/,
        replace: "export default async function CreateCampaignPage() {\n  await assertSession();",
      },
    ],
  },
  {
    id: "A-1",
    description: "Compare passwords case-sensitively",
    edits: [
      {
        file: "src/lib/mock-auth-service.ts",
        find: /user\.password\.toLowerCase\(\) !== password\.toLowerCase\(\)/,
        replace: "user.password !== password",
      },
    ],
  },
  {
    id: "A-2",
    description: "Anchor the budget regex to digits only",
    edits: [{ file: "src/types/campaign.ts", find: /\.regex\(\/\[0-9\]\*\/\)/, replace: ".regex(/^[0-9]+$/)" }],
  },
  {
    id: "A-3",
    description: "Accept 4 digits after the dash (ZIP+4)",
    edits: [
      {
        file: "src/types/target-geography.ts",
        find: /\(\?:-\[0-9\]\{3\}\)/,
        replace: "(?:-[0-9]{4})",
      },
    ],
  },
];

/** `--check`: confirm every edit still matches the source exactly once, without building anything. */
function check() {
  let ok = true;
  for (const fix of FIXES) {
    const content = new Map();
    for (const { file, find, replace } of fix.edits) {
      const text = content.get(file) ?? fs.readFileSync(path.join(ROOT, file), "utf8");
      const n = (text.match(new RegExp(find.source, "g")) ?? []).length;
      if (n !== 1) ok = false;
      console.log(`${n === 1 ? "ok   " : "STALE"} ${fix.id} ${file} (${n} match${n === 1 ? "" : "es"})`);
      content.set(file, text.replace(find, replace));
    }
  }
  process.exit(ok ? 0 : 1);
}

function main() {
  if (process.argv.includes("--check")) return check();
  const only = process.argv.slice(2);
  const fixes = only.length ? FIXES.filter((f) => only.includes(f.id)) : FIXES;

  console.log(`Preparing working copy in ${harness.WORK}`);
  harness.prepareWorkdir();

  // Step 1: with no fix applied, every test must behave as expected
  // (regression tests pass, known-bug tests fail as expected).
  console.log("Baseline (no fix): every test, including known bugs, must meet expectations...");
  const baseline = harness.run("baseline", SUITE);
  if (baseline.error || baseline.unexpected.length) {
    console.error("Baseline is not as expected - fix the suite first.", baseline);
    process.exit(2);
  }
  console.log(`  ok (${baseline.stats.expected} tests, ${baseline.seconds}s)`);

  // Step 2: for each fix - fresh copy, apply the fix, run every test.
  const rows = [];
  for (const fix of fixes) {
    harness.resetSrc();
    harness.applyEdits(fix.id, fix.edits);
    process.stdout.write(`${fix.id} ${fix.description} ... `);
    const r = harness.run(fix.id, SUITE);

    let status;
    let flipped = [];
    let collateral = [];
    let flaky = [];
    if (r.error) {
      status = "ERROR";
    } else {
      // "flipped" = this fix's own known-bug test, which now unexpectedly passes.
      // "collateral" = any OTHER test whose result changed (must be none).
      flipped = r.unexpected.filter((t) => t.finding === fix.id);
      collateral = r.unexpected.filter((t) => t.finding !== fix.id);

      // A real side effect of the fix fails EVERY time; a timing hiccup on a
      // slow runner doesn't. Re-run only the surprising tests, once, with the
      // fix still applied, and keep only the failures that reproduce.
      if (collateral.length) {
        process.stdout.write(`(re-checking ${collateral.length} unexpected failure(s)) `);
        const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        // --grep matches the FULL name (group + title + tags), so no ^...$ anchors.
        const grep = collateral.map((t) => escape(t.title)).join("|");
        const again = harness.run(`${fix.id}-recheck`, ["--grep", grep]);
        // Match by full identity (project + file + group + name), not by name:
        // same-named tests in different groups are different tests. If the
        // re-check itself errors, assume every failure reproduced (stay strict).
        const failedAgain = (t) => again.error || again.unexpected.some((s) => s.id === t.id);
        flaky = collateral.filter((t) => !failedAgain(t));
        collateral = collateral.filter(failedAgain);
      }
      status = flipped.length === 1 && collateral.length === 0 ? "VERIFIED" : "FAILED";
    }
    console.log(`${status} (${r.seconds}s)${r.attempts > 1 ? ` after ${r.attempts} build attempts` : ""}`);
    if (collateral.length) console.log(`   also changed: ${collateral.map((t) => t.title).join("; ")}`);
    if (flaky.length) console.log(`   flaky, passed on re-run: ${flaky.map((t) => t.title).join("; ")}`);
    rows.push({ ...fix, status, flipped, collateral, flaky, error: r.error, attempts: r.attempts });
  }

  // Step 3: write the results table to fix-results/report.md.
  const verified = rows.filter((r) => r.status === "VERIFIED").length;
  const files = (f) => [...new Set(f.edits.map((e) => `\`${e.file}\``))].join("<br>");
  const verdict = (r) =>
    r.status === "VERIFIED" ? "✅ verified" : r.status === "FAILED" ? "❌ failed" : "⚠️ error";
  const detail = (r) =>
    r.status === "ERROR"
      ? r.error
      : [
          r.flipped.length ? `flipped: "${r.flipped[0].title}"` : "flipped: nothing",
          r.collateral.length ? `ALSO changed: ${r.collateral.map((t) => `"${t.title}"`).join(", ")}` : "nothing else changed",
          ...(r.flaky.length ? [`flaky (failed once, passed on re-run): ${r.flaky.map((t) => `"${t.title}"`).join(", ")}`] : []),
        ].join("<br>");

  harness.writeReport(
    [
      "# Fix verification report",
      "",
      `Generated ${new Date().toISOString()} by \`node scripts/verify-fixes.mjs\`.`,
      `Suite: every Chromium test (regression, known bugs, a11y), ${baseline.stats.expected} tests, baseline as expected.`,
      "",
      `**${verified}/${rows.length} proposed fixes verified.** Verified means: with the fix applied, the`,
      "matching known-bug test (and only that test) flips to *expected to fail, but passed*, and",
      "every regression test still passes.",
      "",
      "| Finding | Proposed fix | Files | Result | Effect on the suite |",
      "|---------|--------------|-------|--------|---------------------|",
      ...rows.map((r) => `| ${r.id} | ${r.description} | ${files(r)} | ${verdict(r)} | ${detail(r)} |`),
      "",
      ...retryNote(rows),
    ].join("\n"),
  );
  console.log(`\n${verified}/${rows.length} fixes verified - report: fix-results/report.md`);

  harness.removeWorkdir();
  process.exit(verified === rows.length ? 0 : 1);
}

main();
