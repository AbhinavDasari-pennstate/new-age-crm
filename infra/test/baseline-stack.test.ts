import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildInfra } from "../src/app";
import { fakeApp, fakeConfig, FAKE_ACCOUNT } from "./fixtures";

vi.setConfig({ testTimeout: 60_000 });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let t: Template;
let platform: Template;

beforeAll(() => {
  const app = fakeApp(fakeConfig("production", ["one"]));
  t = Template.fromStack(app.node.findChild(`newage-baseline-${FAKE_ACCOUNT}`) as never);
  platform = Template.fromStack(app.node.findChild("newage-platform-production") as never);
});

describe("CloudTrail", () => {
  it("is on in every region with file validation, and keeps logs 365 days in the bucket and in CloudWatch", () => {
    t.hasResourceProperties("AWS::CloudTrail::Trail", { IsLogging: true, IsMultiRegionTrail: true, IncludeGlobalServiceEvents: true, EnableLogFileValidation: true, KMSKeyId: Match.anyValue() });
    t.hasResourceProperties("AWS::S3::Bucket", { LifecycleConfiguration: { Rules: [Match.objectLike({ ExpirationInDays: 365, Status: "Enabled" })] } });
    const trailLogs = (Object.values(t.findResources("AWS::Logs::LogGroup")) as Json[]).filter((g) => g.Properties.LogGroupName === undefined);
    expect(trailLogs).toHaveLength(1);
    expect(trailLogs[0]?.Properties.RetentionInDays).toBe(365);
  });
});

describe("break-glass", () => {
  it("is a role with a 4 hour cap, assumable only by the sealed SSO permission set with a BG- session name", () => {
    t.hasResourceProperties("AWS::IAM::Role", { RoleName: "newage-break-glass", MaxSessionDuration: 4 * 3600 });
    const role = (Object.values(t.findResources("AWS::IAM::Role")) as Json[]).find((r) => r.Properties.RoleName === "newage-break-glass") as Json;
    const stmt = role.Properties.AssumeRolePolicyDocument.Statement[0] as Json;
    expect(stmt.Condition.ArnLike["aws:PrincipalArn"]).toContain("AWSReservedSSO_NewAgeBreakGlass_*");
    expect(stmt.Condition.StringLike["sts:RoleSessionName"]).toBe("BG-*");
  });

  it("cannot stop CloudTrail, shorten retention, create users or keys, or bypass Object Lock", () => {
    const policies = Object.values(t.findResources("AWS::IAM::Policy")) as Json[];
    const deny = policies.flatMap((p) => p.Properties.PolicyDocument.Statement as Json[]).find((s) => s.Sid === "CannotTamperWithEvidenceOrCreateStandingAccess") as Json;
    expect(deny.Effect).toBe("Deny");
    for (const action of ["cloudtrail:StopLogging", "cloudtrail:DeleteTrail", "s3:BypassGovernanceRetention", "logs:PutRetentionPolicy", "logs:DeleteLogGroup", "iam:CreateUser", "iam:CreateAccessKey", "kms:ScheduleKeyDeletion"]) {
      expect(deny.Action, action).toContain(action);
    }
  });

  it("keeps a break-glass log group for 365 days", () => {
    t.hasResourceProperties("AWS::Logs::LogGroup", { LogGroupName: "/newage/break-glass", RetentionInDays: 365 });
  });

  it("alerts the owner and the DPO when the role is assumed and when an IAM user or key is created", () => {
    expect(Object.keys(t.findResources("AWS::SNS::Subscription"))).toHaveLength(2);
    const filters = Object.values(t.findResources("AWS::Logs::MetricFilter")) as Json[];
    const patterns = filters.map((f) => f.Properties.FilterPattern as string);
    expect(patterns.some((p) => p.includes("AssumeRole") && p.includes("role/newage-break-glass"))).toBe(true);
    expect(patterns.some((p) => p.includes("CreateUser") && p.includes("CreateAccessKey"))).toBe(true);
    const alarms = Object.values(t.findResources("AWS::CloudWatch::Alarm")) as Json[];
    expect(alarms).toHaveLength(2);
    for (const a of alarms) expect(a.Properties.AlarmActions).toHaveLength(1);
  });

  it("needs two alert addresses, one per person of the two-person rule", () => {
    const config = fakeConfig("production", []);
    config.environments[0]!.breakGlassNotifyEmails = ["owner@fake.example"];
    expect(() => buildInfra(config)).toThrow(/two addresses/);
  });

  it("creates no IAM user anywhere in the baseline or platform", () => {
    for (const tpl of [t, platform]) expect(Object.keys(tpl.findResources("AWS::IAM::User"))).toEqual([]);
  });
});

describe("platform", () => {
  it("uses two NAT gateways in production and one elsewhere", () => {
    expect(Object.keys(platform.findResources("AWS::EC2::NatGateway"))).toHaveLength(2);
    const staging = Template.fromStack(fakeApp(fakeConfig("staging", [])).node.findChild("newage-platform-staging") as never);
    expect(Object.keys(staging.findResources("AWS::EC2::NatGateway"))).toHaveLength(1);
  });

  it("scans images on push and refuses to overwrite a tag", () => {
    platform.hasResourceProperties("AWS::ECR::Repository", { ImageTagMutability: "IMMUTABLE", ImageScanningConfiguration: { ScanOnPush: true } });
  });

  it("rejects an environment configured twice or with a bad account", () => {
    const dup = fakeConfig("production", []);
    dup.environments.push({ ...dup.environments[0]! });
    expect(() => buildInfra(dup)).toThrow(/listed twice/);
    const bad = fakeConfig("production", []);
    bad.environments[0]!.account = "abc";
    expect(() => buildInfra(bad)).toThrow(/12 digit/);
  });

  it("rejects a college deployed twice to one environment", () => {
    const config = fakeConfig("production", ["one"]);
    config.deployments.push({ ...config.deployments[0]! });
    expect(() => buildInfra(config)).toThrow(/deployed twice/);
  });
});
