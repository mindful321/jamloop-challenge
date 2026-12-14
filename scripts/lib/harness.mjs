/**
 * Shared harness for the suite-quality scripts:
 *   - scripts/mutation-test.mjs  (inject a bug  -> does the suite go red?)
 *   - scripts/verify-fixes.mjs   (apply a fix   -> does exactly the right test flip?)
 *
 * Both work on a throwaway copy of the app in the OS temp folder, so the real
 * source tree is never modified.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const COPY = ["src", "public", "tests", "package.json", "next.config.ts", "tsconfig.json",
  "postcss.config.mjs", "playwright.config.ts", "eslint.config.mjs"];

export function createHarness({ name, resultsDir, port }) {
  const WORK = path.join(os.tmpdir(), name);
  const RESULTS = path.join(ROOT, resultsDir);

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
    fs.rmSync(RESULTS, { recursive: true, force: true });
    fs.mkdirSync(RESULTS, { recursive: true });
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

  /** Restores pristine app source in the working copy and forces a fresh build. */
  function resetSrc() {
    fs.rmSync(path.join(WORK, "src"), { recursive: true, force: true });
    fs.cpSync(path.join(ROOT, "src"), path.join(WORK, "src"), { recursive: true });
    fs.rmSync(path.join(WORK, ".next"), { recursive: true, force: true });
  }

  /**
   * Applies `{ file, find, replace }` edits. Each `find` regex must match
   * exactly once - otherwise the edit is stale and we stop rather than
   * silently testing something else.
   */
  function applyEdits(id, edits) {
    for (const { file, find, replace } of edits) {
      const full = path.join(WORK, file);
      const before = fs.readFileSync(full, "utf8");
      const matches = before.match(new RegExp(find.source, "g")) ?? [];
      if (matches.length !== 1) {
        throw new Error(`${id}: expected exactly 1 match for ${find} in ${file}, found ${matches.length} - edit is stale`);
      }
      fs.writeFileSync(full, before.replace(find, replace));
    }
  }

  /** Runs Playwright in the working copy; returns stats and every unexpected test. */
  function runOnce(label, args) {
    const jsonFile = path.join(RESULTS, `${label}.json`);
    const started = Date.now();
    // Invoke Playwright's CLI with node directly - no shell. (With a shell, a
    // "|" in a grep pattern is parsed as a pipe on Windows.)
    const cli = path.join(WORK, "node_modules", "@playwright", "test", "cli.js");
    const res = spawnSync(process.execPath, [cli, "test", "--project=chromium", "--reporter=json", "--retries=0", ...args], {
      cwd: WORK,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, PORT: String(port), PLAYWRIGHT_JSON_OUTPUT_NAME: jsonFile, CI: "" },
    });
    const seconds = Math.round((Date.now() - started) / 1000);
    const log = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
    const transient = /An error occurred in `next\/font`/.test(log);

    if (!fs.existsSync(jsonFile)) {
      fs.writeFileSync(path.join(RESULTS, `${label}.log`), log);
      return { error: `no report produced (see ${resultsDir}/${label}.log)`, seconds, transient };
    }
    const report = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
    const unexpected = collectUnexpected(report);

    // A run where nothing executed (e.g. the build broke, so the web server
    // never started) is an ERROR - never a pass, never a "survived".
    const ran = report.stats.expected + report.stats.unexpected + report.stats.flaky;
    if (report.errors?.length || ran === 0) {
      fs.writeFileSync(path.join(RESULTS, `${label}.log`), log);
      const msg = (report.errors ?? []).map((e) => e.message?.split(/\r?\n/)[0]).join("; ");
      return { error: `${msg || "no tests ran"} (see ${resultsDir}/${label}.log)`, seconds, transient };
    }
    return { stats: report.stats, unexpected, seconds };
  }

  /*
   * `next/font/google` downloads Roboto from Google on EVERY build (FINDINGS
   * A-11). Many builds in a row occasionally get a bad response and the build
   * crashes. Retry ONLY that specific, known-transient failure; anything else
   * stays an ERROR. Retries are recorded in the report, not hidden.
   */
  function run(label, args, attempts = 3) {
    let result;
    for (let i = 1; i <= attempts; i++) {
      result = runOnce(label, args);
      result.attempts = i;
      if (!result.transient) break;
      process.stdout.write(`(font download failed, retry ${i}/${attempts - 1}) `);
    }
    return result;
  }

  function writeReport(markdown) {
    fs.writeFileSync(path.join(RESULTS, "report.md"), markdown);
  }

  return { WORK, prepareWorkdir, removeWorkdir, resetSrc, applyEdits, run, writeReport };
}

/**
 * Every test whose result was unexpected in a Playwright JSON report.
 *
 * `title` is the test's own name (for display and --grep). `id` is its full
 * identity - browser project, file, describe groups and name - because names
 * alone repeat: the tenant-isolation tests have identical names in the
 * customerOne and customerTwo groups. (Raised by CodeRabbit in review.)
 */
export function collectUnexpected(report) {
  const unexpected = [];
  const walk = (suite, path) => {
    const here = suite.title ? [...path, suite.title] : path;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) {
        if (t.status !== "unexpected") continue;
        const finding = (t.annotations ?? []).find((a) => a.type === "finding")?.description;
        unexpected.push({
          title: spec.title,
          id: [t.projectName, ...here, spec.title].join(" › "),
          finding: finding?.split("#")[1]?.toUpperCase(),
        });
      }
    }
    for (const s of suite.suites ?? []) walk(s, here);
  };
  for (const s of report.suites ?? []) walk(s, []);
  return unexpected;
}

export function retryNote(rows) {
  const retried = rows.filter((r) => r.attempts > 1);
  return retried.length
    ? [
        "Build retries for the transient `next/font` download failure (FINDINGS A-11): " +
          retried.map((r) => `${r.id} x${r.attempts}`).join(", ") + ".",
        "",
      ]
    : [];
}
