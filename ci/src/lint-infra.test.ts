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
