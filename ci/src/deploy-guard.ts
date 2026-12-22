import { pathToFileURL } from "node:url";

// Runs first in the production deploy workflow, before the environment approval is even requested.
// Production deploys only from main, only for a commit with a recorded master-reviewer PASS and a
// green CI run, and only when the AWS deploy role is configured. Abhinav's approval is the GitHub `production`
// environment's required reviewer, which the workflow's deploy job waits on after this passes.

export const REVIEW_CONTEXT = "master-reviewer";
export const MAIN_REF = "refs/heads/main";
// The whole run is read, not its ci-pass job: a run is green only when ci-pass is (it is a job of it, and fails when any other job failed,
// was cancelled or was skipped), and a rerun keeps the same run, so it stops being "completed" at once. The ci-pass job of a rerun is only
// created after the other jobs end, and until then the old green one was all there was to read.
export const CI_WORKFLOW = "ci.yml";

export type CommitStatus = { context: string; state: string; description?: string | null };
export type WorkflowRun = { status: string; conclusion: string | null };
export type GuardInput = {
  ref: string | undefined;
  sha: string | undefined;
  /** Statuses on `sha`, newest first, as the GitHub commit statuses API returns them. */
  statuses: CommitStatus[];
  /** The runs of CI_WORKFLOW on `sha`, as the GitHub workflow runs API returns them. */
  ciRuns: WorkflowRun[];
  awsDeployRoleArn: string | undefined;
};

const ROLE_ARN = /^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]+$/;

/** Returns what stops the deploy; an empty list means it may go on to the approval step. */
export function checkDeployGuard(i: GuardInput): string[] {
  const problems: string[] = [];
  if (i.ref !== MAIN_REF) problems.push(`ref is ${i.ref ?? "unset"}; production deploys only from ${MAIN_REF}`);
  if (!i.sha || !/^[0-9a-f]{40}$/.test(i.sha)) {
    problems.push("head SHA is missing or not a full 40 character commit id");
  } else {
    const latest = i.statuses.find((s) => s.context === REVIEW_CONTEXT);
    if (!latest) problems.push(`no ${REVIEW_CONTEXT} status is recorded on ${i.sha.slice(0, 7)}; the reviewer's PASS must be recorded on this exact commit`);
    else if (latest.state !== "success") problems.push(`the latest ${REVIEW_CONTEXT} status on ${i.sha.slice(0, 7)} is ${latest.state}, not success`);
    // Every one of them: a commit can carry a run from its pull request and one from main, and a red or unfinished one stops the deploy.
    const notGreen = i.ciRuns.find((r) => r.status !== "completed" || r.conclusion !== "success");
    if (i.ciRuns.length === 0) problems.push(`no ${CI_WORKFLOW} run on ${i.sha.slice(0, 7)}; CI must be green on this exact commit`);
    else if (notGreen) problems.push(`CI on ${i.sha.slice(0, 7)} is ${notGreen.status === "completed" ? notGreen.conclusion : notGreen.status}, not success`);
  }
  if (!i.awsDeployRoleArn) problems.push("AWS is not configured: repository variable AWS_DEPLOY_ROLE_ARN is empty, so there is nothing to deploy with");
  else if (!ROLE_ARN.test(i.awsDeployRoleArn)) problems.push("AWS_DEPLOY_ROLE_ARN is not an IAM role ARN");
  return problems;
}

async function fromGitHub(url: string, what: string, token: string, fetchFn: typeof fetch): Promise<unknown> {
  const res = await fetchFn(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!res.ok) throw new Error(`GitHub ${what} request failed: ${res.status}`);
  return res.json();
}

export async function fetchStatuses(repo: string, sha: string, token: string, fetchFn: typeof fetch = fetch): Promise<CommitStatus[]> {
  return (await fromGitHub(`https://api.github.com/repos/${repo}/commits/${sha}/statuses?per_page=100`, "statuses", token, fetchFn)) as CommitStatus[];
}

export async function fetchCiRuns(repo: string, sha: string, token: string, fetchFn: typeof fetch = fetch): Promise<WorkflowRun[]> {
  const body = (await fromGitHub(`https://api.github.com/repos/${repo}/actions/workflows/${CI_WORKFLOW}/runs?head_sha=${sha}&per_page=100`, "workflow runs", token, fetchFn)) as { workflow_runs?: unknown };
  // An answer with no list of runs reads as no run, which refuses.
  return Array.isArray(body.workflow_runs) ? (body.workflow_runs as WorkflowRun[]) : [];
}

export async function main(env: NodeJS.ProcessEnv, fetchFn: typeof fetch = fetch): Promise<number> {
  const { GITHUB_REF: ref, GITHUB_SHA: sha, GITHUB_REPOSITORY: repo, GH_TOKEN: token } = env;
  let statuses: CommitStatus[] = [];
  let ciRuns: WorkflowRun[] = [];
  if (sha && repo && token) {
    try {
      statuses = await fetchStatuses(repo, sha, token, fetchFn);
      ciRuns = await fetchCiRuns(repo, sha, token, fetchFn);
    } catch (e) {
      console.log(`FAIL: ${(e as Error).message}`);
      return 1;
    }
  }
  const problems = checkDeployGuard({ ref, sha, statuses, ciRuns, awsDeployRoleArn: env.AWS_DEPLOY_ROLE_ARN });
  for (const p of problems) console.log(`REFUSED: ${p}`);
  console.log(problems.length === 0 ? `OK: ${sha} on ${ref} has a ${REVIEW_CONTEXT} PASS, a green ${CI_WORKFLOW} run and AWS is configured; waiting for the production environment approval next` : `FAIL: ${problems.length} reason(s); nothing was deployed`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main(process.env));
}
