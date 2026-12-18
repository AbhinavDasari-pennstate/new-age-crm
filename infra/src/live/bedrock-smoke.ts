import { BEDROCK_INFERENCE_PROFILE_ID } from "../bedrock";
import type { AwsRaw } from "./aws-cli";

// One small completion through the India profile, from ap-south-1. Costs a few tokens, so it runs
// only on request, never in the normal test run.

export interface SmokeResult {
  ok: boolean;
  completion: string;
  /** The Bedrock endpoint the CLI actually called, read from its debug log. */
  endpointHost: string;
  lines: string[];
}

const HOST = /bedrock-runtime\.([a-z0-9-]+)\.amazonaws\.com/;

export function bedrockSmoke(raw: AwsRaw): SmokeResult {
  const r = raw([
    "bedrock-runtime", "converse",
    "--model-id", BEDROCK_INFERENCE_PROFILE_ID,
    "--messages", JSON.stringify([{ role: "user", content: [{ text: "Reply with the single word: ready" }] }]),
    "--inference-config", JSON.stringify({ maxTokens: 16, temperature: 0 }),
    "--output", "json",
    "--debug",
  ]);
  const lines: string[] = [];
  if (r.status !== 0) return { ok: false, completion: "", endpointHost: "", lines: [`converse failed (${r.status}): ${r.stderr.trim().split("\n").pop()}`] };
  let completion = "";
  try {
    completion = String(JSON.parse(r.stdout).output?.message?.content?.[0]?.text ?? "").trim();
  } catch {
    lines.push("converse printed something that is not JSON");
  }
  const endpointHost = HOST.exec(r.stderr)?.[0] ?? "";
  const inIndia = HOST.exec(endpointHost)?.[1] === "ap-south-1";
  lines.push(completion ? `completion: ${completion}` : "no completion text");
  lines.push(endpointHost ? `endpoint: ${endpointHost}` : "endpoint not found in the debug log");
  return { ok: completion !== "" && inIndia, completion, endpointHost, lines };
}
