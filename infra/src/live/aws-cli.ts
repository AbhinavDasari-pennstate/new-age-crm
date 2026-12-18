import { spawnSync } from "node:child_process";
import { REGION } from "../college-config";

// The checks call AWS through the `aws` CLI so they need no SDK and no new dependency, and so a
// test can hand them a fake. Nothing here runs unless a person or the live-checks workflow starts it.

export type RawResult = { stdout: string; stderr: string; status: number | null };
export type AwsRaw = (args: string[]) => RawResult;
export type Aws = (args: string[]) => any; // eslint-disable-line @typescript-eslint/no-explicit-any

export const awsRaw: AwsRaw = (args) => {
  const r = spawnSync("aws", [...args, "--region", REGION], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", status: r.status };
};

export const aws: Aws = (args) => {
  const r = awsRaw([...args, "--output", "json"]);
  if (r.status !== 0) throw new Error(`aws ${args.slice(0, 2).join(" ")} failed (${r.status}): ${r.stderr.trim().split("\n").pop()}`);
  return r.stdout.trim() === "" ? {} : JSON.parse(r.stdout);
};
