import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cases, judge } from "./selftest";

const root = new URL("../../", import.meta.url);
const workflow = readFileSync(new URL(".github/workflows/ci.yml", root), "utf8");
const jobIds = [...workflow.slice(workflow.indexOf("\njobs:")).matchAll(/^ {2}([a-z0-9-]+):\s*$/gm)].map((m) => m[1] as string);

describe("judge", () => {
  it("passes only when the check failed for the expected reason", () => {
    expect(judge({ status: 1, output: "error TS2322: bad" }, /TS2322/).ok).toBe(true);
  });
  it("fails when the check passed on a bad input", () => {
    const v = judge({ status: 0, output: "all good" }, /TS2322/);
    expect(v.ok).toBe(false);
    expect(v.message).toMatch(/passed on its bad fixture/);
  });
  it("fails when the check failed for some other reason", () => {
    const v = judge({ status: 1, output: "command not found" }, /TS2322/);
    expect(v.ok).toBe(false);
    expect(v.message).toMatch(/wrong reason/);
  });
  it("fails when the check could not start", () => {
    expect(judge({ status: null, output: "", error: "ENOENT" }, /x/).ok).toBe(false);
  });
});

describe("selftest coverage", () => {
  it("has a workflow with jobs to compare against", () => {
    expect(jobIds).toContain("ci-selftest");
  });
  it("proves every CI job except ci-selftest and ci-pass with at least one bad fixture", () => {
    const proven = new Set(cases.map((c) => c.job));
    for (const job of jobIds.filter((j) => j !== "ci-selftest" && j !== "ci-pass")) {
      expect(proven, `job ${job} has no ci-selftest case`).toContain(job);
    }
  });
  it("names only jobs that exist", () => {
    for (const c of cases) expect(jobIds, `case ${c.name}`).toContain(c.job);
  });
  it("points every case at a fixture that exists", () => {
    for (const c of cases) expect(existsSync(new URL(c.fixture, root)), c.fixture).toBe(true);
  });
  it("runs every Playwright project in the e2e job, one leg each", () => {
    // The e2e job is a matrix so the two projects run in parallel; a project left out of it would never run in CI.
    const config = readFileSync(new URL("apps/web/playwright.config.ts", root), "utf8");
    const projects = [...config.slice(config.indexOf("projects:")).matchAll(/^\s{6}name: "([^"]+)"/gm)].map((m) => m[1]);
    const e2e = workflow.slice(workflow.indexOf("\n  e2e:"), workflow.indexOf("\n  infra:"));
    const legs = /matrix:\s*\n\s*project: \[([^\]]*)\]/.exec(e2e)?.[1]?.split(",").map((s) => s.trim());
    expect(projects.length).toBeGreaterThan(1);
    expect(legs).toEqual(projects);
    expect(e2e).toContain("--project=${{ matrix.project }}");
  });
  it("leaves no fixture in ci/fixtures/bad unused", () => {
    const used = cases.map((c) => c.fixture);
    for (const entry of readdirSync(new URL("ci/fixtures/bad/", root))) {
      const path = `ci/fixtures/bad/${entry}`;
      expect(used.some((u) => u === path || u.startsWith(`${path}/`)), `${path} is used by no case`).toBe(true);
    }
  });
});
