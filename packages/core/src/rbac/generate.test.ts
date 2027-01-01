import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureRows } from "./fixture";
import { checkOutputs, planOutputs, writeOutputs, DEFAULT_SEED_MIGRATION, MATRIX_TEST, NAV_TS } from "./generate";

const repo = new URL("../../../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const dirs: string[] = [];

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "rbac-gen-"));
  dirs.push(dir);
  cpSync(join(repo, "rbac.yaml"), join(dir, "rbac.yaml"));
  mkdirSync(join(dir, "supabase", "migrations"), { recursive: true });
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("planOutputs", () => {
  it("plans the seed migration, the matrix test and the nav config", () => {
    const root = scratch();
    const paths = planOutputs(root).map((o) => o.path);
    expect(paths).toEqual([DEFAULT_SEED_MIGRATION, MATRIX_TEST, NAV_TS]);
  });

  it("reuses the newest rbac migration instead of adding one", () => {
    const root = scratch();
    writeFileSync(join(root, "supabase/migrations/20260101000000_other.sql"), "select 1;");
    writeFileSync(join(root, "supabase/migrations/20261218100800_rbac_seed.sql"), "-- old");
    writeFileSync(join(root, "supabase/migrations/20270101000000_rbac_sync.sql"), "-- newer");
    expect(planOutputs(root)[0]?.path).toBe("supabase/migrations/20270101000000_rbac_sync.sql");
  });

  it("writes a new migration when asked, leaving the old one untouched", () => {
    const root = scratch();
    writeFileSync(join(root, "supabase/migrations/20261218100800_rbac_seed.sql"), "-- old");
    const plan = planOutputs(root, { newMigration: new Date("2027-02-03T04:05:06Z") });
    expect(plan[0]?.path).toBe("supabase/migrations/20270203040506_rbac_sync.sql");
    writeOutputs(root, plan);
    expect(readFileSync(join(root, "supabase/migrations/20261218100800_rbac_seed.sql"), "utf8")).toBe("-- old");
    expect(readdirSync(join(root, "supabase/migrations")).sort()).toEqual(["20261218100800_rbac_seed.sql", "20270203040506_rbac_sync.sql"]);
  });
});

describe("checkOutputs", () => {
  it("passes right after writing and fails when a permission is added without regenerating", () => {
    const root = scratch();
    writeOutputs(root, planOutputs(root));
    expect(checkOutputs(root)).toEqual([]);

    const yaml = readFileSync(join(root, "rbac.yaml"), "utf8");
    writeFileSync(join(root, "rbac.yaml"), yaml.replace("\n# What each table lets a caller do", "\n  - code: lead.archive\n    grants:\n      DIR: A\n\n# What each table lets a caller do"));
    const problems = checkOutputs(root);
    // Each output carries the hash of the model, so a model change makes all three stale.
    expect(problems.map((p) => p.path)).toEqual([DEFAULT_SEED_MIGRATION, MATRIX_TEST, NAV_TS]);
    expect(problems[0]?.message).toMatch(/stale/);
  });

  it("flags a missing generated file", () => {
    const root = scratch();
    writeOutputs(root, planOutputs(root));
    rmSync(join(root, MATRIX_TEST));
    expect(checkOutputs(root).map((p) => [p.path, p.message])).toEqual([[MATRIX_TEST, expect.stringMatching(/missing/)]]);
  });

  it("flags a hand edit of a generated file", () => {
    const root = scratch();
    writeOutputs(root, planOutputs(root));
    writeFileSync(join(root, NAV_TS), `${readFileSync(join(root, NAV_TS), "utf8")}// edited\n`);
    expect(checkOutputs(root).map((p) => p.path)).toEqual([NAV_TS]);
  });

  it("creates parent folders when writing", () => {
    const root = scratch();
    writeOutputs(root, planOutputs(root));
    expect(existsSync(dirname(join(root, MATRIX_TEST)))).toBe(true);
  });
});

describe("the fixture", () => {
  it("leaves every enquiry reference to the counter: a fixed NA-27-000001 is the number the counter hands out first in 2027", () => {
    expect(fixtureRows().leads?.filter((r) => "enquiry_ref" in r.cols)).toEqual([]);
  });

  it("dates its open turning-18 case out of reach: once its window has passed, the daily job reminds it on the day the flow test expects none", () => {
    expect(JSON.stringify([fixtureRows().handover_cases, fixtureRows().handover_notices]).match(/date '20[0-8]\d-/g)).toBeNull();
  });
});
