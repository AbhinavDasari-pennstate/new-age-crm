import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lintWorkflow } from "./lint-workflows";

const real = new URL("../../.github/workflows/", import.meta.url);
const bad = (dir: string, file: string) => lintWorkflow(file, readFileSync(new URL(`../fixtures/bad/${dir}/${file}`, import.meta.url), "utf8")).map((f) => f.rule);

describe("lint-workflows on the real workflows", () => {
  it("finds nothing in any workflow", () => {
    const files = readdirSync(real).filter((f) => f.endsWith(".yml"));
    expect(files).toEqual(expect.arrayContaining(["ci.yml", "deploy-production.yml", "deploy-staging.yml", "deploy-preview.yml", "preview-reset.yml", "live-checks.yml"]));
    for (const f of files) expect(lintWorkflow(f, readFileSync(new URL(f, real), "utf8")), f).toEqual([]);
  });
});

describe("production deploy gates", () => {
  it("requires the production environment", () => expect(bad("workflow-no-environment", "deploy-production.yml")).toEqual(["production-environment"]));
  it("refuses any trigger but a manual one", () => expect(bad("workflow-pr-trigger", "deploy-production.yml")).toEqual(["production-trigger"]));
  it("refuses stored AWS keys", () => expect(bad("workflow-static-keys", "deploy-production.yml")).toEqual(["static-aws-keys"]));
  it("requires the guard job that checks review and AWS", () => expect(bad("workflow-no-guard", "deploy-production.yml").sort()).toEqual(["production-guard", "production-needs-guard"]));
  it("requires the guard to see the AWS role, so it can refuse without it", () => expect(bad("workflow-guard-blind-to-aws", "deploy-production.yml")).toEqual(["production-guard"]));
  it("requires the deploy job to refuse non-main refs itself", () => expect(bad("workflow-no-main-check", "deploy-production.yml")).toEqual(["production-main-only"]));
});

describe("every workflow", () => {
  it("refuses unpinned actions and continue-on-error", () => expect(bad("workflow-unpinned", "ci.yml")).toEqual(["unpinned-action", "continue-on-error"]));
  it("refuses pull_request_target", () => {
    expect(lintWorkflow("x.yml", "on:\n  pull_request_target:\njobs: {}\n").map((f) => f.rule)).toEqual(["pull-request-target"]);
  });
  it("makes a job that assumes an AWS role name its environment, because each deploy role trusts one environment only", () => {
    const job = (environment: string) =>
      `on: workflow_dispatch\njobs:\n  j:\n    runs-on: x\n${environment}    steps:\n      - uses: aws-actions/configure-aws-credentials@${"a".repeat(40)}\n        with:\n          role-to-assume: arn:aws:iam::1:role/x\n`;
    expect(lintWorkflow("live-checks.yml", job("")).map((f) => f.rule)).toEqual(["oidc-needs-environment"]);
    expect(lintWorkflow("live-checks.yml", job("    environment: staging\n"))).toEqual([]);
    expect(lintWorkflow("live-checks.yml", job("    environment:\n      name: staging\n"))).toEqual([]);
  });
  it("refuses the live checks workflow when its AWS job names no environment", () => expect(bad("workflow-oidc-no-environment", "live-checks.yml")).toEqual(["oidc-needs-environment"]));
  it("does not report the production deploy job twice: production-environment already holds it", () => {
    expect(bad("workflow-no-environment", "deploy-production.yml")).not.toContain("oidc-needs-environment");
  });
  it("keeps the preview reset to preview secrets", () => {
    const text = "on: workflow_dispatch\njobs:\n  r:\n    runs-on: x\n    steps:\n      - run: echo ${{ secrets.PRODUCTION_DATABASE_URL }}\n";
    expect(lintWorkflow("preview-reset.yml", text).map((f) => f.rule)).toEqual(["preview-reset-scope"]);
  });
});
