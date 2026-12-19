import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Definition of done, R1-M6: no personal data in logs. The enquiry handles a name, a phone, an email and a date of birth, so
// the code that touches them writes nothing to any log. The one console call is the notice printer, a command line tool that
// prints a usage line and holds no personal data.
const ROOT = path.resolve(__dirname, "../../../..");
const DIRS = ["packages/core/src/enquiry", "apps/web/app/enquire", "apps/web/app/parent", "apps/web/app/account", "apps/web/app/api/v1/enquiry", "apps/web/app/api/v1/account", "apps/web/components/public", "apps/web/lib"];
const ALLOWED = new Set(["packages/core/src/enquiry/print-notice-sql.ts"]);

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return sources(rel);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [rel] : [];
  });
}

describe("no personal data in logs", () => {
  it("writes nothing to the console or a logger in the code that handles an enquiry", () => {
    const files = DIRS.flatMap(sources);
    expect(files.length).toBeGreaterThan(30);
    const found = files.filter((f) => !ALLOWED.has(f) && /\bconsole\s*\.|\blogger\s*\.|\bpino\b|\bwinston\b/.test(readFileSync(path.join(ROOT, f), "utf8")));
    expect(found).toEqual([]);
  });
});
