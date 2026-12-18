import { describe, it } from "vitest";

// Live tests need an AWS account (or a Supabase token). Without one they are SKIPPED, which the test
// run reports as skipped and the zero-test guard does not count as passed. Setting REQUIRE_LIVE_AWS=1
// (the live-checks workflow does) turns a missing credential into a FAILURE, so a live run can never
// go green by skipping. LIVE_AWS=1 is an explicit opt-in so a developer's own AWS profile is never
// used by accident.

export type LiveKind = "aws" | "supabase";
export interface Gate {
  run: boolean;
  required: boolean;
  why: string;
}

const AWS_CREDENTIAL_VARS = ["AWS_ACCESS_KEY_ID", "AWS_PROFILE", "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI"];

export function liveGate(kind: LiveKind, env: NodeJS.ProcessEnv = process.env): Gate {
  const required = env.REQUIRE_LIVE_AWS === "1";
  if (kind === "supabase") {
    const ok = env.LIVE_SUPABASE === "1" && !!env.SUPABASE_ACCESS_TOKEN;
    return { run: ok, required, why: ok ? "" : "needs LIVE_SUPABASE=1 and SUPABASE_ACCESS_TOKEN (no Supabase org exists yet)" };
  }
  if (env.LIVE_AWS !== "1") return { run: false, required, why: "needs LIVE_AWS=1 (no AWS account exists yet)" };
  if (!AWS_CREDENTIAL_VARS.some((v) => env[v])) return { run: false, required, why: `LIVE_AWS=1 but none of ${AWS_CREDENTIAL_VARS.join(", ")} is set` };
  return { run: true, required, why: "" };
}

/** A suite that runs only against real infrastructure. Skipped when it cannot run; failing when it must run and cannot. */
export function liveSuite(name: string, kind: LiveKind, body: () => void, env: NodeJS.ProcessEnv = process.env): void {
  const gate = liveGate(kind, env);
  if (gate.run) describe(name, body);
  else if (gate.required) describe(name, () => it("live checks are required but cannot run", () => { throw new Error(`${name}: ${gate.why}`); }));
  else describe.skip(`${name} [needs live ${kind}: ${gate.why}]`, body);
}
