import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { checkDeployGuard, fetchStatuses, main, type GuardInput } from "./deploy-guard";

const sha = "a".repeat(40);
const green = { name: "ci-pass", status: "completed", conclusion: "success", app: { slug: "github-actions" } };
const ok: GuardInput = {
  ref: "refs/heads/main",
  sha,
  statuses: [{ context: "master-reviewer", state: "success", description: "PASS" }],
  checkRuns: [green],
  awsDeployRoleArn: "arn:aws:iam::111111111111:role/newage-github-deploy",
};

describe("checkDeployGuard", () => {
  it("allows main with a reviewer PASS and AWS configured", () => {
    expect(checkDeployGuard(ok)).toEqual([]);
  });

  it("refuses every ref that is not main", () => {
    for (const ref of ["refs/heads/feature", "refs/heads/main-2", "refs/pull/1/merge", "refs/tags/v1", undefined]) {
      expect(checkDeployGuard({ ...ok, ref }).join(" "), String(ref)).toMatch(/production deploys only from refs\/heads\/main/);
    }
  });

  it("refuses when no reviewer status is recorded on the head SHA", () => {
    expect(checkDeployGuard({ ...ok, statuses: [] }).join(" ")).toMatch(/no master-reviewer status/);
    expect(checkDeployGuard({ ...ok, statuses: [{ context: "ci/other", state: "success" }] }).join(" ")).toMatch(/no master-reviewer status/);
  });

  it("uses the newest reviewer status: a later failure beats an earlier PASS", () => {
    const statuses = [{ context: "master-reviewer", state: "failure" }, { context: "master-reviewer", state: "success" }];
    expect(checkDeployGuard({ ...ok, statuses }).join(" ")).toMatch(/is failure, not success/);
    const recovered = [{ context: "master-reviewer", state: "success" }, { context: "master-reviewer", state: "failure" }];
    expect(checkDeployGuard({ ...ok, statuses: recovered })).toEqual([]);
  });

  it("refuses a pending reviewer status", () => {
    expect(checkDeployGuard({ ...ok, statuses: [{ context: "master-reviewer", state: "pending" }] }).join(" ")).toMatch(/pending/);
  });

  it("refuses a commit with no ci-pass check of GitHub Actions on it", () => {
    for (const checkRuns of [[], [{ ...green, name: "unit" }], [{ ...green, app: { slug: "some-other-app" } }]]) {
      expect(checkDeployGuard({ ...ok, checkRuns }).join(" "), JSON.stringify(checkRuns)).toMatch(/no ci-pass check has run on aaaaaaa/);
    }
  });

  it("refuses a ci-pass that is red, cancelled, skipped or still running, even beside a green one", () => {
    for (const [status, conclusion, word] of [["completed", "failure", "failure"], ["completed", "cancelled", "cancelled"], ["completed", "skipped", "skipped"], ["in_progress", null, "in_progress"], ["queued", null, "queued"]] as const) {
      const bad = { ...green, status, conclusion };
      for (const checkRuns of [[bad], [green, bad]]) {
        expect(checkDeployGuard({ ...ok, checkRuns }).join(" "), word).toContain(`ci-pass on aaaaaaa is ${word}, not success`);
      }
    }
  });

  it("refuses without AWS configured, and with something that is not a role ARN", () => {
    expect(checkDeployGuard({ ...ok, awsDeployRoleArn: undefined }).join(" ")).toMatch(/AWS is not configured/);
    expect(checkDeployGuard({ ...ok, awsDeployRoleArn: "" }).join(" ")).toMatch(/AWS is not configured/);
    expect(checkDeployGuard({ ...ok, awsDeployRoleArn: "AKIAFAKEFAKEFAKE" }).join(" ")).toMatch(/not an IAM role ARN/);
  });

  it("refuses a missing or short SHA", () => {
    expect(checkDeployGuard({ ...ok, sha: undefined }).join(" ")).toMatch(/40 character/);
    expect(checkDeployGuard({ ...ok, sha: "abc1234" }).join(" ")).toMatch(/40 character/);
  });

  it("reports every reason at once", () => {
    expect(checkDeployGuard({ ref: "refs/heads/x", sha, statuses: [], checkRuns: [], awsDeployRoleArn: undefined })).toHaveLength(4);
  });
});

// The statuses answer with `body`; the check runs answer with `checkRuns`.
const respond = (body: unknown, status = 200, checkRuns: unknown[] = [green]): typeof fetch =>
  (async (u: string) => new Response(JSON.stringify(u.includes("/check-runs") ? { total_count: checkRuns.length, check_runs: checkRuns } : body), { status })) as unknown as typeof fetch;
const passed = [{ context: "master-reviewer", state: "success" }];
const env = { GITHUB_REF: "refs/heads/main", GITHUB_SHA: sha, GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t", AWS_DEPLOY_ROLE_ARN: ok.awsDeployRoleArn };

describe("main", () => {
  // main prints its verdict; keep the test output free of FAIL lines that are expected here.
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("exits 0 when the API shows a PASS", async () => {
    expect(await main(env, respond([{ context: "master-reviewer", state: "success" }]))).toBe(0);
  });
  it("exits 1 when the API shows no reviewer status", async () => {
    expect(await main(env, respond([]))).toBe(1);
  });
  it("exits 1 when the status request itself fails: no answer is not a PASS", async () => {
    expect(await main(env, respond({ message: "Bad credentials" }, 401))).toBe(1);
  });
  it("exits 1 when AWS is not configured even if the review passed", async () => {
    expect(await main({ ...env, AWS_DEPLOY_ROLE_ARN: "" }, respond([{ context: "master-reviewer", state: "success" }]))).toBe(1);
  });
  it("exits 1 when ci-pass on this commit is not green", async () => {
    expect(await main(env, respond(passed, 200, []))).toBe(1);
    expect(await main(env, respond(passed, 200, [{ ...green, conclusion: "failure" }]))).toBe(1);
  });
  it("exits 1 when the check runs cannot be read: no answer is not green", async () => {
    const statusesOnly = (async (u: string) => new Response(JSON.stringify(passed), { status: u.includes("/check-runs") ? 403 : 200 })) as unknown as typeof fetch;
    expect(await main(env, statusesOnly)).toBe(1);
  });
  it("asks for the ci-pass check runs of the head SHA", async () => {
    const urls: string[] = [];
    const spy = (async (u: string) => {
      urls.push(u);
      return new Response(JSON.stringify(u.includes("/check-runs") ? { check_runs: [green] } : passed));
    }) as unknown as typeof fetch;
    expect(await main(env, spy)).toBe(0);
    expect(urls).toContain(`https://api.github.com/repos/owner/repo/commits/${sha}/check-runs?check_name=ci-pass&per_page=100`);
  });
  it("is given the permission to read check runs by the production workflow", () => {
    const workflow = parse(readFileSync(join(__dirname, "../../.github/workflows/deploy-production.yml"), "utf8")) as { jobs: { guard: { permissions: Record<string, string> } } };
    expect(workflow.jobs.guard.permissions.checks).toBe("read");
  });
  it("sends the token and asks for the head SHA's statuses", async () => {
    let url = "";
    let auth = "";
    const spy = (async (u: string, init: RequestInit) => {
      url = u;
      auth = (init.headers as Record<string, string>).Authorization ?? "";
      return new Response("[]");
    }) as unknown as typeof fetch;
    await fetchStatuses("owner/repo", sha, "tok", spy);
    expect(url).toBe(`https://api.github.com/repos/owner/repo/commits/${sha}/statuses?per_page=100`);
    expect(auth).toBe("Bearer tok");
  });
});
