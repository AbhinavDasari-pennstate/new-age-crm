import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";

// Static checks on GitHub workflows. The production deploy's three gates (main only, a recorded
// reviewer PASS, Abhinav's environment approval) and its refusal to run without AWS are properties
// of the YAML, so they are checked here and proven by ci-selftest against bad copies.

export type Finding = { file: string; rule: string; message: string };
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const PINNED = /^[^@]+@[0-9a-f]{40}$/;
const asArray = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

function steps(job: Json): Json[] {
  return asArray(job.steps) as Json[];
}

const assumesAwsRole = (job: Json): boolean =>
  steps(job).some((s) => (typeof s.uses === "string" && s.uses.startsWith("aws-actions/configure-aws-credentials@")) || s.with?.["role-to-assume"] !== undefined);
const environmentOf = (job: Json): string => String((typeof job.environment === "string" ? job.environment : job.environment?.name) ?? "");

export function lintWorkflow(file: string, text: string): Finding[] {
  const out: Finding[] = [];
  const add = (rule: string, message: string) => out.push({ file, rule, message });
  const wf = (parse(text) ?? {}) as Json;
  const jobs = (wf.jobs ?? {}) as Record<string, Json>;
  const triggers = wf.on ?? wf.true ?? {}; // YAML 1.1 readers turn a bare `on` into true

  if (JSON.stringify(triggers).includes("pull_request_target")) add("pull-request-target", "pull_request_target runs with secrets on code from forks");
  if (/AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY/.test(text.replace(/^\s*#.*$/gm, ""))) add("static-aws-keys", "long-lived AWS keys are not allowed; use OIDC (role-to-assume)");

  for (const [name, job] of Object.entries(jobs)) {
    if (job["continue-on-error"] === true) add("continue-on-error", `job ${name} can fail without failing the run`);
    // Each deploy and audit role trusts one GitHub environment (token subject repo:<owner>/<repo>:environment:<name>).
    // A job with no environment presents a branch subject, which no such role accepts. The production deploy job is
    // held to the stricter `production-environment` rule below, so it is not reported twice.
    const productionDeploy = file.endsWith("deploy-production.yml") && name === "deploy";
    if (assumesAwsRole(job) && environmentOf(job) === "" && !productionDeploy) {
      add("oidc-needs-environment", `job ${name} assumes an AWS role but names no \`environment:\`; the role trusts one environment only, so the assume would be refused`);
    }
    for (const s of steps(job)) {
      if (s["continue-on-error"] === true) add("continue-on-error", `a step in job ${name} can fail without failing the run`);
      if (typeof s.uses === "string" && !s.uses.startsWith("./") && !PINNED.test(s.uses.split(" ")[0] as string)) {
        add("unpinned-action", `${s.uses} is not pinned to a commit SHA`);
      }
    }
  }

  if (file.endsWith("deploy-production.yml")) lintProduction(wf, jobs, triggers, add);
  if (file.endsWith("preview-reset.yml")) {
    for (const m of text.matchAll(/secrets\.([A-Z0-9_]+)/g)) {
      if (!(m[1] as string).startsWith("PREVIEW_")) add("preview-reset-scope", `secrets.${m[1]} is not a preview secret; the nightly reset must reach the preview project only`);
    }
  }
  return out;
}

function lintProduction(wf: Json, jobs: Record<string, Json>, triggers: Json, add: (rule: string, message: string) => void) {
  const keys = typeof triggers === "string" ? [triggers] : Object.keys(triggers);
  if (keys.length !== 1 || keys[0] !== "workflow_dispatch") add("production-trigger", `production deploys only on workflow_dispatch, found: ${keys.join(", ") || "nothing"}`);

  const guard = jobs.guard;
  const deploy = jobs.deploy;
  if (!guard || !steps(guard).some((s) => typeof s.run === "string" && s.run.includes("ci/src/deploy-guard.ts"))) {
    add("production-guard", "a `guard` job must run ci/src/deploy-guard.ts (main only, reviewer PASS, AWS configured)");
  } else if (!steps(guard).some((s) => s.env?.AWS_DEPLOY_ROLE_ARN !== undefined)) {
    add("production-guard", "the guard step must be given AWS_DEPLOY_ROLE_ARN so it can refuse when AWS is not configured");
  }
  if (!deploy) {
    add("production-deploy", "no `deploy` job");
    return;
  }
  const env = typeof deploy.environment === "string" ? deploy.environment : deploy.environment?.name;
  if (env !== "production") add("production-environment", "the deploy job must use the `production` environment, where Abhinav's approval is required");
  if (!asArray(deploy.needs).includes("guard")) add("production-needs-guard", "the deploy job must need the guard job");
  if (!String(deploy.if ?? "").includes("github.ref == 'refs/heads/main'")) add("production-main-only", "the deploy job must also refuse any ref but main");
  if (deploy.permissions?.["id-token"] !== "write") add("production-oidc", "the deploy job needs `id-token: write` for OIDC");
  const cred = steps(deploy).find((s) => typeof s.uses === "string" && s.uses.startsWith("aws-actions/configure-aws-credentials@"));
  if (!cred) add("production-oidc", "the deploy job must configure AWS credentials with aws-actions/configure-aws-credentials");
  else if (!String(cred.with?.["role-to-assume"] ?? "").includes("vars.AWS_DEPLOY_ROLE_ARN")) add("production-oidc", "role-to-assume must be vars.AWS_DEPLOY_ROLE_ARN");
  if (guard?.permissions?.["id-token"] === "write") add("production-guard", "the guard job must not hold AWS credentials");
  if (wf.permissions?.["id-token"] === "write") add("production-oidc", "id-token: write belongs on the deploy job only, not the whole workflow");
}

function main(argv: string[]): number {
  const dir = argv[0];
  if (!dir || !existsSync(dir)) {
    console.error("usage: lint-workflows <workflows-dir>");
    return 2;
  }
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  if (files.length === 0) {
    console.log(`FAIL: no workflows in ${dir}; a check that read nothing proves nothing`);
    return 1;
  }
  const findings = files.flatMap((f) => lintWorkflow(f, readFileSync(join(dir, f), "utf8")));
  for (const f of findings) console.log(`${f.file}: [${f.rule}] ${f.message}`);
  console.log(findings.length === 0 ? `OK: ${files.length} workflows checked` : `FAIL: ${findings.length} finding(s) in ${files.length} workflows`);
  return findings.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
