import { pathToFileURL } from "node:url";

// Runs first in the production deploy workflow, before the environment approval is even requested.
// Production deploys only from main, only for a commit with a recorded master-reviewer PASS, and
// only when the AWS deploy role is configured. Abhinav's approval is the GitHub `production`
// environment's required reviewer, which the workflow's deploy job waits on after this passes.

export const REVIEW_CONTEXT = "master-reviewer";
export const MAIN_REF = "refs/heads/main";

export type CommitStatus = { context: string; state: string; description?: string | null };
export type GuardInput = {
  ref: string | undefined;
  sha: string | undefined;
  /** Statuses on `sha`, newest first, as the GitHub commit statuses API returns them. */
  statuses: CommitStatus[];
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
  }
  if (!i.awsDeployRoleArn) problems.push("AWS is not configured: repository variable AWS_DEPLOY_ROLE_ARN is empty, so there is nothing to deploy with");
  else if (!ROLE_ARN.test(i.awsDeployRoleArn)) problems.push("AWS_DEPLOY_ROLE_ARN is not an IAM role ARN");
  return problems;
}

export async function fetchStatuses(repo: string, sha: string, token: string, fetchFn: typeof fetch = fetch): Promise<CommitStatus[]> {
  const res = await fetchFn(`https://api.github.com/repos/${repo}/commits/${sha}/statuses?per_page=100`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!res.ok) throw new Error(`GitHub statuses request failed: ${res.status}`);
  return (await res.json()) as CommitStatus[];
}

export async function main(env: NodeJS.ProcessEnv, fetchFn: typeof fetch = fetch): Promise<number> {
  const { GITHUB_REF: ref, GITHUB_SHA: sha, GITHUB_REPOSITORY: repo, GH_TOKEN: token } = env;
  let statuses: CommitStatus[] = [];
  if (sha && repo && token) {
    try {
      statuses = await fetchStatuses(repo, sha, token, fetchFn);
    } catch (e) {
      console.log(`FAIL: ${(e as Error).message}`);
      return 1;
    }
  }
  const problems = checkDeployGuard({ ref, sha, statuses, awsDeployRoleArn: env.AWS_DEPLOY_ROLE_ARN });
  for (const p of problems) console.log(`REFUSED: ${p}`);
  console.log(problems.length === 0 ? `OK: ${sha} on ${ref} has a ${REVIEW_CONTEXT} PASS and AWS is configured; waiting for the production environment approval next` : `FAIL: ${problems.length} reason(s); nothing was deployed`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main(process.env));
}
