import type { Aws } from "./aws-cli";

// The production account checks from roadmap R1-M1: zero IAM users, and CloudTrail and every
// New Age log group reporting 365 days. Pure logic over `aws` CLI answers, so it is unit tested
// offline with fake answers; it only means something when run against a real account.

export const REQUIRED_RETENTION_DAYS = 365;
/** The name infra/src/college-config.ts bucketNames() gives a college's log archive. */
const ARCHIVE_BUCKET = /^newage-[a-z0-9-]+-(?:preview|staging|production)-logs-\d{12}$/;
export type CheckResult = { ok: boolean; lines: string[] };

export function checkNoIamUsers(aws: Aws): CheckResult {
  const users = (aws(["iam", "list-users"]).Users ?? []) as { UserName: string }[];
  const rootKeys = Number(aws(["iam", "get-account-summary"]).SummaryMap?.AccountAccessKeysPresent ?? -1);
  const lines = [`IAM users: ${users.length}${users.length ? ` (${users.map((u) => u.UserName).join(", ")})` : ""}`, `root access keys: ${rootKeys}`];
  return { ok: users.length === 0 && rootKeys === 0, lines };
}

export function checkRetention(aws: Aws): CheckResult {
  const lines: string[] = [];
  let ok = true;
  const fail = (m: string) => { ok = false; lines.push(`FAIL ${m}`); };

  const trails = (aws(["cloudtrail", "describe-trails"]).trailList ?? []) as { Name: string; S3BucketName?: string; IsMultiRegionTrail?: boolean; LogFileValidationEnabled?: boolean; CloudWatchLogsLogGroupArn?: string }[];
  const trail = trails.find((t) => t.IsMultiRegionTrail);
  if (!trail) {
    fail("no multi-region CloudTrail trail");
  } else {
    const status = aws(["cloudtrail", "get-trail-status", "--name", trail.Name]);
    if (status.IsLogging !== true) fail(`trail ${trail.Name} is not logging`);
    if (!trail.LogFileValidationEnabled) fail(`trail ${trail.Name} has no log file validation`);
    if (trail.S3BucketName) {
      const rules = (aws(["s3api", "get-bucket-lifecycle-configuration", "--bucket", trail.S3BucketName]).Rules ?? []) as { Status: string; Expiration?: { Days?: number } }[];
      const days = rules.filter((r) => r.Status === "Enabled").map((r) => r.Expiration?.Days);
      if (days.includes(REQUIRED_RETENTION_DAYS)) lines.push(`trail bucket ${trail.S3BucketName}: expires after ${REQUIRED_RETENTION_DAYS} days`);
      else fail(`trail bucket ${trail.S3BucketName}: expiry is ${days.join(",") || "not set"}, needs ${REQUIRED_RETENTION_DAYS}`);
    }
    const arn = trail.CloudWatchLogsLogGroupArn;
    const groupName = arn?.split(":log-group:")[1]?.replace(/:\*$/, "");
    if (!groupName) fail(`trail ${trail.Name} sends nothing to CloudWatch Logs`);
    else {
      const g = (aws(["logs", "describe-log-groups", "--log-group-name-prefix", groupName]).logGroups ?? []).find((x: { logGroupName: string }) => x.logGroupName === groupName);
      if (g?.retentionInDays === REQUIRED_RETENTION_DAYS) lines.push(`trail log group ${groupName}: ${REQUIRED_RETENTION_DAYS} days`);
      else fail(`trail log group ${groupName}: retention is ${g?.retentionInDays ?? "never expire"}, needs ${REQUIRED_RETENTION_DAYS}`);
    }
  }

  // Every college's log archive bucket (infra/src/observability.ts) keeps its files exactly 365 days: every whole-bucket rule says 365, and there is at least one, so a second, shorter rule cannot delete files early.
  const archives = ((aws(["s3api", "list-buckets"]).Buckets ?? []) as { Name: string }[]).map((b) => b.Name).filter((n) => ARCHIVE_BUCKET.test(n));
  if (archives.length === 0) fail("no log archive bucket exists, so there is nothing to report on");
  for (const bucket of archives) {
    const rules = (aws(["s3api", "get-bucket-lifecycle-configuration", "--bucket", bucket]).Rules ?? []) as { Status: string; Expiration?: { Days?: number }; Filter?: { Prefix?: string; Tag?: unknown; And?: unknown }; Prefix?: string }[];
    const whole = rules.filter((r) => r.Status === "Enabled" && !r.Prefix && !r.Filter?.Prefix && !r.Filter?.Tag && !r.Filter?.And).map((r) => r.Expiration?.Days);
    if (whole.length > 0 && whole.every((d) => d === REQUIRED_RETENTION_DAYS)) lines.push(`log archive ${bucket}: expires after ${REQUIRED_RETENTION_DAYS} days`);
    else fail(`log archive ${bucket}: expiry is ${whole.join(",") || "not set"}, needs ${REQUIRED_RETENTION_DAYS}`);
  }

  const groups = (aws(["logs", "describe-log-groups", "--log-group-name-prefix", "/newage/"]).logGroups ?? []) as { logGroupName: string; retentionInDays?: number }[];
  if (groups.length === 0) fail("no /newage/ log groups exist, so there is nothing to report on");
  for (const g of groups) {
    if (g.retentionInDays === REQUIRED_RETENTION_DAYS) lines.push(`${g.logGroupName}: ${REQUIRED_RETENTION_DAYS} days`);
    else fail(`${g.logGroupName}: retention is ${g.retentionInDays ?? "never expire"}, needs ${REQUIRED_RETENTION_DAYS}`);
  }
  return { ok, lines };
}
