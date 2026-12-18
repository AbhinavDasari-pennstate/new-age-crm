import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export type Verdict = { ok: boolean; message: string };

// A runner that ran nothing exits 0. Both guards turn that into a failure.

export function checkVitestJson(text: string): Verdict {
  let report: { numTotalTests?: unknown; numPassedTests?: unknown };
  try {
    report = JSON.parse(text);
  } catch {
    return { ok: false, message: "vitest report is not valid JSON" };
  }
  const total = report.numTotalTests;
  const passed = report.numPassedTests;
  if (typeof total !== "number" || typeof passed !== "number") {
    return { ok: false, message: "vitest report has no test counts" };
  }
  if (total === 0) return { ok: false, message: "vitest found zero tests" };
  if (passed === 0) return { ok: false, message: `zero tests passed (${total} found, none passed)` };
  return { ok: true, message: `vitest: ${passed} of ${total} tests passed` };
}

export function checkTap(text: string): Verdict {
  const match = /Files=(\d+), Tests=(\d+)/.exec(text);
  if (!match) return { ok: false, message: "pg_prove summary line not found" };
  const tests = Number(match[2]);
  if (tests === 0 || /Result: NOTESTS/.test(text)) {
    return { ok: false, message: "pgTAP ran zero tests" };
  }
  if (!/Result: PASS/.test(text)) return { ok: false, message: "pgTAP result is not PASS" };
  return { ok: true, message: `pgTAP: ${tests} tests passed` };
}

function main(argv: string[]): number {
  const [kind, file] = argv;
  if ((kind !== "vitest" && kind !== "tap") || !file) {
    console.error("usage: assert-nonzero-tests <vitest|tap> <report-file>");
    return 2;
  }
  const text = readFileSync(file, "utf8");
  const verdict = kind === "vitest" ? checkVitestJson(text) : checkTap(text);
  console.log(`${verdict.ok ? "OK" : "FAIL"}: ${verdict.message}`);
  return verdict.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
