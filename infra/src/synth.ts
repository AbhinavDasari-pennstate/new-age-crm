import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildInfra } from "./app";
import { exampleConfig } from "./example-config";
import { loadInfraConfig } from "./load-config";

// Writes CloudFormation templates to infra/cdk.out. Offline: no credentials, no network.
// Usage: tsx src/synth.ts [outdir] [--example]
// With --example it plans two invented colleges instead of the real config, for CI checks.
export function synthToDir(outdir: string, opts: { example?: boolean; env?: NodeJS.ProcessEnv } = {}): string[] {
  const app = buildInfra(opts.example ? exampleConfig() : loadInfraConfig(opts.env ?? process.env), { outdir });
  return app.synth().stacks.map((s) => s.stackName);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const example = args.includes("--example");
  const outdir = resolve(args.find((a) => !a.startsWith("--")) ?? "cdk.out");
  const stacks = synthToDir(outdir, { example });
  console.log(`synthesized ${stacks.length} stacks to ${outdir}: ${stacks.join(", ")}`);
}
