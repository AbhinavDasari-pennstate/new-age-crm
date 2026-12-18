import { fileURLToPath, pathToFileURL } from "node:url";
import { fixtureSql } from "../../packages/core/src/rbac/fixture";
import { checkOutputs, planOutputs, writeOutputs } from "../../packages/core/src/rbac/generate";
import { generateMatrix } from "../../packages/core/src/rbac/matrix";
import { loadModel } from "../../packages/core/src/rbac/model";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// `rbac-generate write` regenerates the SQL seed, the pgTAP matrix and the nav config from rbac.yaml.
// `rbac-generate check` is the rbac-drift CI job: it fails when any of them is stale or missing.
// `rbac-generate fixture` prints the SQL of the matrix's test world; the postgrest-probe job loads it.
// --root <dir> points both at another tree (the ci-selftest uses it). --new-migration writes the
// seed as a new migration instead of rewriting the newest one (use it once a deploy has applied it).

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export function main(argv: string[]): number {
  const cmd = argv[0];
  const rootIdx = argv.indexOf("--root");
  const root = rootIdx >= 0 ? (argv[rootIdx + 1] ?? "") : repoRoot;
  if ((cmd !== "write" && cmd !== "check" && cmd !== "fixture") || root === "") {
    console.error("usage: rbac-generate <write|check|fixture> [--root <dir>] [--new-migration]");
    return 2;
  }
  if (cmd === "fixture") {
    console.log(fixtureSql());
    return 0;
  }
  if (cmd === "check") {
    const problems = checkOutputs(root);
    for (const p of problems) console.log(`${p.path}: [rbac-drift] ${p.message}`);
    console.log(problems.length === 0 ? "OK: generated files match rbac.yaml" : `FAIL: ${problems.length} generated file(s) out of date`);
    return problems.length === 0 ? 0 : 1;
  }
  const outputs = planOutputs(root, argv.includes("--new-migration") ? { newMigration: new Date() } : {});
  writeOutputs(root, outputs);
  const model = loadModel(readFileSync(join(root, "rbac.yaml"), "utf8"));
  const matrix = generateMatrix(model);
  for (const o of outputs) console.log(`wrote ${o.path}`);
  console.log(`rls_matrix_r1: ${matrix.assertions} assertions`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
