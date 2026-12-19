import { describe, expect, it } from "vitest";
import { checkNoIamUsers, checkRetention } from "../src/live/account-checks";
import type { Aws, AwsRaw } from "../src/live/aws-cli";
import { bedrockSmoke } from "../src/live/bedrock-smoke";
import { judgeDrill, type DrillEvidence } from "../src/live/break-glass-drill";

// These test the CHECK LOGIC with invented answers. They say nothing about any real account.
// The checks themselves run in infra/test/live/*.int.test.ts, which are skipped until AWS exists.

type Answers = Record<string, unknown>;
const fakeAws = (answers: Answers): Aws => (args) => {
  const key = args.slice(0, 2).join(" ");
  if (!(key in answers)) throw new Error(`unexpected call: ${key}`);
  const a = answers[key];
  return typeof a === "function" ? (a as (x: string[]) => unknown)(args) : a;
};

const goodAnswers = (over: Answers = {}): Answers => ({
  "iam list-users": { Users: [] },
  "iam get-account-summary": { SummaryMap: { AccountAccessKeysPresent: 0 } },
  "cloudtrail describe-trails": { trailList: [{ Name: "t", S3BucketName: "b", IsMultiRegionTrail: true, LogFileValidationEnabled: true, CloudWatchLogsLogGroupArn: "arn:aws:logs:ap-south-1:1:log-group:trail-logs:*" }] },
  "cloudtrail get-trail-status": { IsLogging: true },
  "s3api get-bucket-lifecycle-configuration": { Rules: [{ Status: "Enabled", Expiration: { Days: 365 } }] },
  "s3api list-buckets": { Buckets: [{ Name: "b" }, { Name: "newage-a-production-docs-111111111111" }, { Name: "newage-a-production-logs-111111111111" }] },
  "logs describe-log-groups": (args: string[]) => ({
    logGroups: args[3] === "trail-logs" ? [{ logGroupName: "trail-logs", retentionInDays: 365 }] : [{ logGroupName: "/newage/a/web", retentionInDays: 365 }, { logGroupName: "/newage/a/worker", retentionInDays: 365 }],
  }),
  ...over,
});

describe("zero IAM users", () => {
  it("passes with no users and no root keys", () => expect(checkNoIamUsers(fakeAws(goodAnswers())).ok).toBe(true));
  it("fails and names the user when one exists", () => {
    const r = checkNoIamUsers(fakeAws(goodAnswers({ "iam list-users": { Users: [{ UserName: "deployer" }] } })));
    expect(r.ok).toBe(false);
    expect(r.lines.join(" ")).toContain("deployer");
  });
  it("fails when the root user has an access key", () => {
    expect(checkNoIamUsers(fakeAws(goodAnswers({ "iam get-account-summary": { SummaryMap: { AccountAccessKeysPresent: 1 } } }))).ok).toBe(false);
  });
  it("fails when the answer cannot be read, rather than passing", () => {
    expect(checkNoIamUsers(fakeAws(goodAnswers({ "iam get-account-summary": {} }))).ok).toBe(false);
  });
});

describe("365 day retention", () => {
  it("passes when the trail, its bucket, its log group and every /newage/ group say 365", () => {
    const r = checkRetention(fakeAws(goodAnswers()));
    expect(r.ok).toBe(true);
    expect(r.lines.filter((l) => /365/.test(l)).length).toBeGreaterThanOrEqual(4);
  });
  it("fails on a log group kept 90 days", () => {
    const r = checkRetention(fakeAws(goodAnswers({ "logs describe-log-groups": (a: string[]) => ({ logGroups: a[3] === "trail-logs" ? [{ logGroupName: "trail-logs", retentionInDays: 365 }] : [{ logGroupName: "/newage/a/web", retentionInDays: 90 }] }) })));
    expect(r.ok).toBe(false);
    expect(r.lines.join("\n")).toMatch(/FAIL \/newage\/a\/web: retention is 90/);
  });
  it("fails on a log group that never expires", () => {
    const r = checkRetention(fakeAws(goodAnswers({ "logs describe-log-groups": (a: string[]) => ({ logGroups: a[3] === "trail-logs" ? [{ logGroupName: "trail-logs", retentionInDays: 365 }] : [{ logGroupName: "/newage/a/web" }] }) })));
    expect(r.lines.join("\n")).toMatch(/never expire/);
  });
  it("fails when no /newage/ log group exists: nothing to report is not a pass", () => {
    const r = checkRetention(fakeAws(goodAnswers({ "logs describe-log-groups": (a: string[]) => ({ logGroups: a[3] === "trail-logs" ? [{ logGroupName: "trail-logs", retentionInDays: 365 }] : [] }) })));
    expect(r.ok).toBe(false);
  });
  it("checks every log archive bucket's lifecycle too, and only those", () => {
    const seen: string[] = [];
    const r = checkRetention(fakeAws(goodAnswers({ "s3api get-bucket-lifecycle-configuration": (a: string[]) => (seen.push(a[3] ?? ""), { Rules: [{ Status: "Enabled", Expiration: { Days: 365 } }] }) })));
    expect(r.ok).toBe(true);
    expect(seen).toEqual(["b", "newage-a-production-logs-111111111111"]);
    expect(r.lines.join("\n")).toMatch(/log archive newage-a-production-logs-111111111111: expires after 365 days/);
  });
  it("fails when a log archive expires at 90 days, never, or has no lifecycle at all", () => {
    const archiveRules = (rules: unknown) => (a: string[]) => (a[3] === "b" ? { Rules: [{ Status: "Enabled", Expiration: { Days: 365 } }] } : (rules as { Rules?: unknown[] }));
    expect(checkRetention(fakeAws(goodAnswers({ "s3api get-bucket-lifecycle-configuration": archiveRules({ Rules: [{ Status: "Enabled", Expiration: { Days: 90 } }] }) }))).ok).toBe(false);
    expect(checkRetention(fakeAws(goodAnswers({ "s3api get-bucket-lifecycle-configuration": archiveRules({ Rules: [] }) }))).ok).toBe(false);
    const r = checkRetention(fakeAws(goodAnswers({ "s3api get-bucket-lifecycle-configuration": archiveRules({ Rules: [{ Status: "Enabled", Expiration: { Days: 365 }, Filter: { Prefix: "logs/" } }] }) })));
    expect(r.ok).toBe(false);
    expect(r.lines.join("\n")).toMatch(/FAIL log archive newage-a-production-logs-111111111111/);
  });
  it("fails when a log archive has a second, shorter whole-bucket rule beside the 365 day one, in either order", () => {
    const archiveRules = (rules: unknown[]) => (a: string[]) => (a[3] === "b" ? { Rules: [{ Status: "Enabled", Expiration: { Days: 365 } }] } : { Rules: rules });
    const good = { Status: "Enabled", Expiration: { Days: 365 } };
    const short = { Status: "Enabled", Expiration: { Days: 30 } };
    for (const rules of [[good, short], [short, good]]) {
      const r = checkRetention(fakeAws(goodAnswers({ "s3api get-bucket-lifecycle-configuration": archiveRules(rules) })));
      expect(r.ok).toBe(false);
      expect(r.lines.join("\n")).toMatch(/FAIL log archive newage-a-production-logs-111111111111/);
    }
    // A disabled rule, or one limited to a prefix, is not a whole-bucket rule and does not change the answer.
    const ignored = [good, { Status: "Disabled", Expiration: { Days: 30 } }, { Status: "Enabled", Expiration: { Days: 30 }, Filter: { Prefix: "tmp/" } }];
    expect(checkRetention(fakeAws(goodAnswers({ "s3api get-bucket-lifecycle-configuration": archiveRules(ignored) }))).ok).toBe(true);
  });
  it("fails when no log archive bucket exists: nothing to report is not a pass", () => {
    expect(checkRetention(fakeAws(goodAnswers({ "s3api list-buckets": { Buckets: [{ Name: "b" }] } }))).ok).toBe(false);
  });
  it("fails when the trail bucket expires at 90 days or CloudTrail is off", () => {
    expect(checkRetention(fakeAws(goodAnswers({ "s3api get-bucket-lifecycle-configuration": { Rules: [{ Status: "Enabled", Expiration: { Days: 90 } }] } }))).ok).toBe(false);
    expect(checkRetention(fakeAws(goodAnswers({ "cloudtrail get-trail-status": { IsLogging: false } }))).ok).toBe(false);
    expect(checkRetention(fakeAws(goodAnswers({ "cloudtrail describe-trails": { trailList: [] } }))).ok).toBe(false);
  });
});

describe("Bedrock smoke", () => {
  const ok = (host = "bedrock-runtime.ap-south-1.amazonaws.com", text = "ready"): AwsRaw => () => ({ status: 0, stdout: JSON.stringify({ output: { message: { content: [{ text }] } } }), stderr: `Making request to https://${host}/model/in.anthropic.claude-sonnet-5/converse` });
  it("passes on a completion from the ap-south-1 endpoint", () => {
    const r = bedrockSmoke(ok());
    expect(r).toMatchObject({ ok: true, completion: "ready", endpointHost: "bedrock-runtime.ap-south-1.amazonaws.com" });
  });
  it("fails when the endpoint is not ap-south-1", () => expect(bedrockSmoke(ok("bedrock-runtime.us-east-1.amazonaws.com")).ok).toBe(false));
  it("fails on an empty completion, an error, or an unreadable answer", () => {
    expect(bedrockSmoke(ok(undefined, "")).ok).toBe(false);
    expect(bedrockSmoke(() => ({ status: 255, stdout: "", stderr: "AccessDeniedException" })).ok).toBe(false);
    expect(bedrockSmoke(() => ({ status: 0, stdout: "not json", stderr: "bedrock-runtime.ap-south-1.amazonaws.com" })).ok).toBe(false);
  });
  it("asks for the India profile by id", () => {
    let args: string[] = [];
    bedrockSmoke((a) => { args = a; return { status: 1, stdout: "", stderr: "" }; });
    expect(args[args.indexOf("--model-id") + 1]).toBe("in.anthropic.claude-sonnet-5");
  });
});

describe("break-glass drill evidence", () => {
  const good: DrillEvidence = {
    entry: { opened: "2026-12-20T10:00:00Z", closed: "2026-12-20T10:12:00Z", reason: "Quarterly drill: confirm sealed access works", people: ["Owner", "College DPO"], ticket: "BG-20261220-drill" },
    assumeRoleSessions: ["BG-20261220-drill"],
    pgauditLines: ["AUDIT: SESSION,1,1,READ,SELECT,TABLE,public.leads,select 1"],
  };
  it("passes a 12 minute session by two people with a reason, a log entry, a matching CloudTrail event and pgaudit lines", () => expect(judgeDrill(good)).toEqual({ ok: true, problems: [] }));
  it("fails a session shorter than 10 minutes", () => expect(judgeDrill({ ...good, entry: { ...good.entry!, closed: "2026-12-20T10:05:00Z" } }).problems.join(" ")).toMatch(/needs 10/));
  it("fails a session over the 4 hour cap", () => expect(judgeDrill({ ...good, entry: { ...good.entry!, closed: "2026-12-20T15:00:00Z" } }).ok).toBe(false));
  it("fails one person, or the same person twice", () => {
    expect(judgeDrill({ ...good, entry: { ...good.entry!, people: ["Owner"] } }).ok).toBe(false);
    expect(judgeDrill({ ...good, entry: { ...good.entry!, people: ["Owner", " owner "] } }).ok).toBe(false);
  });
  it("fails a missing reason, no log entry, no CloudTrail event, or no pgaudit lines", () => {
    expect(judgeDrill({ ...good, entry: { ...good.entry!, reason: "drill" } }).ok).toBe(false);
    expect(judgeDrill({ ...good, entry: undefined }).ok).toBe(false);
    expect(judgeDrill({ ...good, assumeRoleSessions: [] }).ok).toBe(false);
    expect(judgeDrill({ ...good, pgauditLines: [] }).ok).toBe(false);
    expect(judgeDrill({ ...good, pgauditLines: ["LOG: connection received"] }).ok).toBe(false);
  });
});

import { gatherDrillEvidence } from "../src/live/break-glass-evidence";

describe("gathering drill evidence", () => {
  const entry = { opened: "2026-12-20T10:00:00Z", closed: "2026-12-20T10:12:00Z", reason: "Quarterly drill: confirm sealed access works", people: ["Owner", "College DPO"], ticket: "BG-1" };
  const calls: string[][] = [];
  const aws = fakeAws({
    "logs filter-log-events": (args: string[]) => {
      calls.push(args);
      const group = args[args.indexOf("--log-group-name") + 1];
      if (group === "bg") return { events: [{ message: "noise" }, { message: JSON.stringify(entry) }] };
      if (group === "trail") return { events: [{ message: JSON.stringify({ requestParameters: { roleSessionName: "BG-1" } }) }] };
      return { events: [{ message: "AUDIT: SESSION,1,1,READ,SELECT" }] };
    },
  });
  it("reads the entry, the CloudTrail session and the pgaudit lines for the session window", () => {
    const e = gatherDrillEvidence(aws, { ticket: "BG-1", breakGlassLogGroup: "bg", trailLogGroup: "trail", pgauditLogGroup: "pg" });
    expect(judgeDrill(e)).toEqual({ ok: true, problems: [] });
    const pg = calls.find((c) => c.includes("pg"))!;
    expect(pg[pg.indexOf("--start-time") + 1]).toBe(String(Date.parse(entry.opened)));
    expect(pg[pg.indexOf("--end-time") + 1]).toBe(String(Date.parse(entry.closed)));
  });
  it("finds nothing, and so fails the drill, when the log has no entry for the ticket", () => {
    const empty = fakeAws({ "logs filter-log-events": { events: [] } });
    const e = gatherDrillEvidence(empty, { ticket: "BG-1", breakGlassLogGroup: "bg", trailLogGroup: "trail", pgauditLogGroup: "pg" });
    expect(e.entry).toBeUndefined();
    expect(judgeDrill(e).ok).toBe(false);
  });
});
