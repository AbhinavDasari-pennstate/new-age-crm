import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

// .github/workflows/live-checks.yml is the only place the live checks run unattended, with REQUIRE_LIVE_AWS=1.
// Under that flag a test that cannot run FAILS. So every test file the workflow runs must be given, by the
// workflow, every variable it reads; a file whose inputs the workflow cannot give is run by hand instead.
const workflow = parse(readFileSync(new URL("../../.github/workflows/live-checks.yml", import.meta.url), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const job = workflow.jobs.live;
const steps = job.steps as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
const testStep = steps.find((s) => typeof s.run === "string" && s.run.includes("vitest run"));
const liveDir = new URL("./live/", import.meta.url);

// Files named on the vitest command line, e.g. `pnpm exec vitest run infra/test/live/a.int.test.ts infra/test/live/b.int.test.ts`.
const run: string[] = ((testStep?.run as string) ?? "").split(/\s+/).filter((w) => w.startsWith("infra/test/live/")).map((w) => w.replace("infra/test/live/", ""));

// Read only behind `it.skipIf(...)`: absent, the case is reported skipped, never failed. The signed-in HTML case
// needs a session cookie and there is no sign-in until a later milestone.
const OPTIONAL_INPUTS = ["EDGE_SIGNED_IN_COOKIE"];

describe("live-checks workflow", () => {
  it("runs the edge cache and account checks, and no other live file", () => {
    expect(run.sort()).toEqual(["account-checks.int.test.ts", "edge-cache.int.test.ts"]);
  });
  it("runs inside the environment it was asked to check, so the audit role's trust matches", () => {
    expect(job.environment).toBe("${{ inputs.environment }}");
    expect(job.permissions["id-token"]).toBe("write");
  });
  it("assumes the audit role and never a deploy role", () => {
    const cred = steps.find((s) => typeof s.uses === "string" && s.uses.startsWith("aws-actions/configure-aws-credentials@"));
    expect(cred?.with["role-to-assume"]).toBe("${{ vars.AWS_AUDIT_ROLE_ARN }}");
    expect(JSON.stringify(workflow)).not.toMatch(/AWS_DEPLOY_ROLE_ARN|AWS_STAGING_ROLE_ARN|AWS_PREVIEW_ROLE_ARN/);
  });
  it("requires live AWS, so a run cannot go green by skipping", () => {
    expect(testStep?.env).toMatchObject({ LIVE_AWS: "1", REQUIRE_LIVE_AWS: "1" });
  });
  it("gives every file it runs every variable that file reads, so nothing fails only because the workflow left one out", () => {
    const provided = new Set(Object.keys(testStep?.env ?? {}));
    for (const file of run) {
      const read = [...readFileSync(new URL(file, liveDir), "utf8").matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1] as string);
      for (const name of new Set(read)) expect(provided.has(name) || OPTIONAL_INPUTS.includes(name), `${file} reads ${name}, which the workflow does not set`).toBe(true);
    }
  });
  it("leaves out every other live file, each of which needs an input or a role this workflow never has", () => {
    // audit-ship: write access to the audit bucket, to put and try to delete a locked object. supabase-org: a Supabase token.
    // break-glass-drill: a drill ticket and two log groups. bedrock-smoke: the staging worker's Bedrock permission, which a
    // read-only audit role must not hold. A new live file lands here on purpose.
    const byHand = readdirSync(liveDir).filter((f) => f.endsWith(".int.test.ts") && !run.includes(f)).sort();
    expect(byHand).toEqual(["audit-ship.int.test.ts", "bedrock-smoke.int.test.ts", "break-glass-drill.int.test.ts", "supabase-org.int.test.ts"]);
  });
  it("stops with a plain message when a variable it needs is empty", () => {
    const check = steps.find((s) => typeof s.run === "string" && s.run.includes("AWS_AUDIT_ROLE_ARN") && s.run.includes("exit 1"));
    expect(check, "no step refuses on a missing variable").toBeDefined();
    expect(check?.run).toContain("EDGE_BASE_URL");
    expect(steps.indexOf(check as object)).toBeLessThan(steps.findIndex((s) => typeof s.uses === "string" && s.uses.startsWith("aws-actions/")));
  });
});
