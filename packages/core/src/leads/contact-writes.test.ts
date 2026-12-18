import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// R1-M4 follow-up 7: a mask, a blind index or a ciphertext reaches api.create_lead and api.update_lead_contact only from
// protectContact, through the two builders in leads.ts. Any other file that names those arguments could hand one a plain
// phone number (the database refuses a number in a mask too, as a second lock).
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (["node_modules", ".next", ".claude", "dist", "coverage", ".git", "playwright-report", "test-results"].includes(n)) return [];
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(n) && !/\.(test|spec)\.tsx?$/.test(n) ? [p] : [];
  });

// The second file is the end-to-end stand-in for the database: it receives the arguments the builders made, as the real functions do,
// and builds none.
const ALLOWED = new Set(["packages/core/src/leads/leads.ts", "apps/web/e2e/support/fake-leads.ts"]);

describe("contact data is written through protectContact only", () => {
  it("finds the sources it is meant to check", () => {
    expect(sources(join(root, "packages")).length).toBeGreaterThan(30);
    expect(sources(join(root, "apps")).length).toBeGreaterThan(30);
  });

  it("names the masked and blind-index arguments of the contact writers only in the file that builds them", () => {
    const files = [...sources(join(root, "packages")), ...sources(join(root, "apps"))];
    const offenders = files
      .map((f) => relative(root, f).replaceAll("\\", "/"))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => /\bp_(phone|email)_(masked|bidx|enc)\b/.test(readFileSync(join(root, rel), "utf8")));
    expect(offenders).toEqual([]);
  });
});
