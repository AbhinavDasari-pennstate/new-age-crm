import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadModel } from "../../packages/core/src/rbac/model";
import { principals } from "../../packages/core/src/rbac/oracle";
import { probeMismatches, type Observation } from "../../packages/core/src/rbac/probe";

// Checks a file of PostgREST probe observations against the matrix. The probe test calls the same
// function itself; this entry point lets ci-selftest feed it a recorded bad observation.
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export function main(argv: string[]): number {
  const file = argv[0];
  if (!file) {
    console.error("usage: probe-compare <observed.json>");
    return 2;
  }
  const model = loadModel(readFileSync(`${repoRoot}rbac.yaml`, "utf8"));
  const observed = JSON.parse(readFileSync(file, "utf8")) as Observation[];
  const mismatches = probeMismatches(model, observed);
  for (const m of mismatches) console.log(m);
  console.log(mismatches.length === 0 ? `OK: ${principals().length} principals got what the matrix allows` : `FAIL: ${mismatches.length} mismatch(es)`);
  return mismatches.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
