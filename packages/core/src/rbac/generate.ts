import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateMatrix } from "./matrix";
import { loadModel } from "./model";
import { generateNav } from "./nav";
import { generateSeedSql } from "./sql-seed";

export const DEFAULT_SEED_MIGRATION = "supabase/migrations/20261218100800_rbac_seed.sql";
export const MATRIX_TEST = "supabase/tests/database/rls_matrix_r2.test.sql";
export const NAV_TS = "packages/core/src/rbac/nav.generated.ts";

export type Output = { path: string; content: string };
export type Problem = { path: string; message: string };

const RBAC_MIGRATION = /^\d{14}_rbac_(seed|sync)\.sql$/;

function newestRbacMigration(root: string): string | null {
  const dir = join(root, "supabase", "migrations");
  if (!existsSync(dir)) return null;
  const names = readdirSync(dir).filter((n) => RBAC_MIGRATION.test(n)).sort();
  const last = names[names.length - 1];
  return last ? `supabase/migrations/${last}` : null;
}

const stamp = (d: Date): string => d.toISOString().replace(/[-:T]/g, "").slice(0, 14);

// What the generators write from rbac.yaml. The seed goes into the newest rbac migration, or a new
// one (`newMigration`, once a deploy has applied the old one).
export function planOutputs(root: string, opts: { newMigration?: Date } = {}): Output[] {
  const model = loadModel(readFileSync(join(root, "rbac.yaml"), "utf8"));
  const seedPath = opts.newMigration ? `supabase/migrations/${stamp(opts.newMigration)}_rbac_sync.sql` : (newestRbacMigration(root) ?? DEFAULT_SEED_MIGRATION);
  return [
    { path: seedPath, content: generateSeedSql(model) },
    { path: MATRIX_TEST, content: generateMatrix(model).sql },
    { path: NAV_TS, content: generateNav(model) },
  ];
}

export function writeOutputs(root: string, outputs: Output[]): void {
  for (const o of outputs) {
    const file = join(root, o.path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, o.content);
  }
}

// The rbac-drift check: every generated file must equal what rbac.yaml generates now.
export function checkOutputs(root: string): Problem[] {
  const problems: Problem[] = [];
  for (const o of planOutputs(root)) {
    const file = join(root, o.path);
    if (!existsSync(file)) problems.push({ path: o.path, message: "missing: run `pnpm rbac:generate`" });
    else if (readFileSync(file, "utf8") !== o.content) problems.push({ path: o.path, message: "stale: rbac.yaml changed or the file was edited by hand; run `pnpm rbac:generate`" });
  }
  return problems;
}
