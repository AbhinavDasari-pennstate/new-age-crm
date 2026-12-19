import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Definition of done, R1-M2: no personal data in logs. Every line a service writes goes through the logger
// (logger.ts), whose fields are ids and numbers. This test fails when server code writes anywhere else: the console, the
// process streams, or a logging library. The one file that holds the process stream is the sink itself.
const ROOT = path.resolve(__dirname, "../../../..");
const DIRS = ["packages/core/src", "apps/web/app", "apps/web/lib", "apps/web/components", "apps/worker/src"];
const TOP_FILES = ["apps/web/proxy.ts", "apps/web/instrumentation.ts", "apps/web/instrumentation-client.ts"];
// The sink writes the finished line. print-notice-sql.ts is a command line tool for a person at a keyboard: it prints one
// usage line and the notice SQL, and handles no applicant data.
const ALLOWED = new Set(["packages/core/src/observability/stdout.ts", "packages/core/src/enquiry/print-notice-sql.ts"]);

export const RAW_OUTPUT = /\bconsole\b|\bprocess\s*\.\s*std(?:out|err)\b|\bstd(?:out|err)\.write\b|\bpino\b|\bwinston\b|\bbunyan\b|node:console|from\s+["']console["']/;

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "fixtures" ? [] : sources(rel);
    return /\.(ts|tsx)$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) ? [rel] : [];
  });
}

const stripComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("no raw output in server code", () => {
  it("recognises every way of writing to the console or the process streams", () => {
    for (const code of [
      "console.log(x)",
      'console["error"](x)',
      "globalThis.console.warn(x)",
      "process.stdout.write(line)",
      "process . stderr . write(line)",
      "stdout.write(line)",
      'import pino from "pino"',
      'import { createLogger } from "winston"',
      'import { Console } from "node:console"',
    ]) {
      expect(RAW_OUTPUT.test(stripComments(code)), code).toBe(true);
    }
    expect(RAW_OUTPUT.test(stripComments("// console.log is not used here\nconst consoleLabel = 1;\nlog.info('x')"))).toBe(false);
  });

  it("finds none in the code that runs on the server, apart from the sink and the notice printer", () => {
    const files = [...DIRS.flatMap(sources), ...TOP_FILES];
    expect(files.length).toBeGreaterThan(100);
    const found = files.filter((f) => {
      if (ALLOWED.has(f)) return false;
      try {
        return RAW_OUTPUT.test(stripComments(readFileSync(path.join(ROOT, f), "utf8")));
      } catch {
        return false; // a top-level file that this milestone has not created yet
      }
    });
    expect(found).toEqual([]);
  });

  it("scans the files it names: the sink exists and the web instrumentation hooks are among them", () => {
    for (const f of ["packages/core/src/observability/stdout.ts", "apps/web/instrumentation.ts", "apps/web/instrumentation-client.ts"]) {
      expect(() => readFileSync(path.join(ROOT, f), "utf8"), f).not.toThrow();
    }
  });
});
