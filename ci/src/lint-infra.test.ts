import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lintTemplate } from "./lint-infra";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/bad/${name}/stack.template.json`, import.meta.url), "utf8"));
const rules = (name: string) => lintTemplate("stack.template.json", fixture(name)).map((f) => f.rule);

describe("lint-infra", () => {
  it("flags IAM users and access keys", () => {
    expect(rules("infra-iam-user")).toEqual(["iam-user", "iam-user"]);
  });
  it("flags a bucket that does not block public access, and a policy that opens it to anyone", () => {
    expect(rules("infra-public-bucket")).toEqual(["public-bucket", "public-bucket"]);
  });
  it("flags log groups under 365 days or with no retention", () => {
    const found = lintTemplate("s", fixture("infra-short-retention"));
    expect(found.map((f) => f.rule)).toEqual(["log-retention", "log-retention"]);
    expect(found[0]?.message).toMatch(/30 days/);
    expect(found[1]?.message).toMatch(/forever/);
  });
  it("flags a log archive bucket that expires before 365 days or never", () => {
    const found = lintTemplate("s", fixture("infra-log-archive-expiry"));
    expect(found.map((f) => f.rule)).toEqual(["log-archive-lifecycle", "log-archive-lifecycle"]);
    expect(found[0]?.message).toMatch(/90 days/);
    expect(found[1]?.message).toMatch(/never/);
  });
  it("holds a log archive to a whole-bucket 365 day rule: a prefix rule, a disabled rule or 400 days do not count", () => {
    const archive = (rules: unknown[] | undefined) => ({ Resources: { A: { Type: "AWS::S3::Bucket", Properties: { BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "aws:kms" } }] }, PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true }, Tags: [{ Key: "newage:purpose", Value: "log-archive" }], ...(rules ? { LifecycleConfiguration: { Rules: rules } } : {}) } } } });
    const rulesOf = (t: object) => lintTemplate("s", t).map((f) => f.rule);
    expect(rulesOf(archive([{ Status: "Enabled", ExpirationInDays: 365 }]))).toEqual([]);
    expect(rulesOf(archive([{ Status: "Enabled", ExpirationInDays: 365, Prefix: "logs/" }]))).toEqual(["log-archive-lifecycle"]);
    expect(rulesOf(archive([{ Status: "Disabled", ExpirationInDays: 365 }]))).toEqual(["log-archive-lifecycle"]);
    expect(rulesOf(archive([{ Status: "Enabled", ExpirationInDays: 400 }]))).toEqual(["log-archive-lifecycle"]);
    expect(rulesOf(archive([{ Status: "Enabled", ExpirationInDays: 365, TagFilters: [{ Key: "a", Value: "b" }] }]))).toEqual(["log-archive-lifecycle"]);
  });
  it("holds every whole-bucket expiry of a log archive to 365: a second, shorter rule beside the right one fails", () => {
    const archive = (rules: unknown[]) => ({ Resources: { A: { Type: "AWS::S3::Bucket", Properties: { BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "aws:kms" } }] }, PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true }, Tags: [{ Key: "newage:purpose", Value: "log-archive" }], LifecycleConfiguration: { Rules: rules } } } } });
    const found = lintTemplate("s", archive([{ Status: "Enabled", ExpirationInDays: 365 }, { Status: "Enabled", ExpirationInDays: 30 }]));
    expect(found.map((f) => f.rule)).toEqual(["log-archive-lifecycle"]);
    expect(found[0]?.message).toMatch(/365, 30 days/);
    expect(lintTemplate("s", archive([{ Status: "Enabled", ExpirationInDays: 30 }, { Status: "Enabled", ExpirationInDays: 365 }])).map((f) => f.rule)).toEqual(["log-archive-lifecycle"]);
    // A disabled shorter rule does nothing, and a rule limited to a prefix is not a whole-bucket rule: neither changes the answer.
    expect(lintTemplate("s", archive([{ Status: "Enabled", ExpirationInDays: 365 }, { Status: "Disabled", ExpirationInDays: 30 }, { Status: "Enabled", ExpirationInDays: 30, Prefix: "tmp/" }]))).toEqual([]);
  });
  it("leaves other buckets alone: the documents bucket expires its quarantine at 30 days", () => {
    const t = { Resources: { D: { Type: "AWS::S3::Bucket", Properties: { BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "aws:kms" } }] }, PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true }, LifecycleConfiguration: { Rules: [{ Status: "Enabled", Prefix: "quarantine/", ExpirationInDays: 30 }] } } } } };
    expect(lintTemplate("s", t)).toEqual([]);
  });
  it("flags wildcard actions and an administrator policy outside the break-glass role", () => {
    expect(rules("infra-wildcard-admin").sort()).toEqual(["admin-outside-break-glass", "wildcard-action"]);
  });
  it("accepts the administrator policy on the break-glass role only", () => {
    const t = { Resources: { R: { Type: "AWS::IAM::Role", Properties: { RoleName: "newage-break-glass", ManagedPolicyArns: ["arn:aws:iam::aws:policy/AdministratorAccess"] } } } };
    expect(lintTemplate("s", t)).toEqual([]);
  });
  it("accepts an encrypted private bucket and a 365 day log group", () => {
    const t = {
      Resources: {
        B: { Type: "AWS::S3::Bucket", Properties: { BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "aws:kms" } }] }, PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true } } },
        L: { Type: "AWS::Logs::LogGroup", Properties: { RetentionInDays: 365 } },
      },
    };
    expect(lintTemplate("s", t)).toEqual([]);
  });
  it("flags Fargate tasks that get public IPs", () => {
    const t = { Resources: { S: { Type: "AWS::ECS::Service", Properties: { NetworkConfiguration: { AwsvpcConfiguration: { AssignPublicIp: "ENABLED" } } } } } };
    expect(lintTemplate("s", t).map((f) => f.rule)).toEqual(["ecs-public-ip"]);
  });
});
