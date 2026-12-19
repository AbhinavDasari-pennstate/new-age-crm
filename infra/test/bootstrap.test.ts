import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";

// The one template applied by hand, once per account, by an administrator. Not part of the CDK plan.
const text = readFileSync(new URL("../bootstrap/github-deploy-role.yaml", import.meta.url), "utf8");
// CloudFormation's short tags (!Sub, !Ref) are not plain YAML; read them as unknown and quiet the warnings.
const template = parse(text, { logLevel: "silent" }) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("GitHub deploy role bootstrap template", () => {
  it("trusts one repository and one environment through OIDC, never a branch wildcard", () => {
    expect(text).toContain("token.actions.githubusercontent.com:sub: !Sub repo:${GitHubRepository}:environment:${GitHubEnvironment}");
    expect(text).toContain("token.actions.githubusercontent.com:aud: sts.amazonaws.com");
    expect(text).toContain("sts:AssumeRoleWithWebIdentity");
    expect(text).not.toMatch(/StringLike/);
    expect(text).not.toMatch(/sub:.*\*/);
  });
  it("offers only the three environments", () => {
    expect(template.Parameters.GitHubEnvironment.AllowedValues).toEqual(["preview", "staging", "production"]);
  });
  it("grants no wildcard action and no user or access key", () => {
    expect(text).not.toMatch(/Action:\s*"?\*"?\s*$/m);
    expect(text).not.toMatch(/iam:Create(User|AccessKey)|AWS::IAM::User|AWS::IAM::AccessKey/);
    expect(text).not.toMatch(/AdministratorAccess|PowerUserAccess/);
  });
  it("limits pushes and secrets to newage names", () => {
    expect(text).toContain("repository/newage-*");
    expect(text).toContain("secret:newage/*");
  });
});

// The read-only role the live-checks workflow assumes, so that an audit never holds a deploy role.
const auditText = readFileSync(new URL("../bootstrap/github-audit-role.yaml", import.meta.url), "utf8");
const audit = parse(auditText, { logLevel: "silent" }) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const auditActions: string[] = audit.Resources.AuditRole.Properties.Policies.flatMap((p: any) => p.PolicyDocument.Statement.flatMap((s: any) => [s.Action].flat())); // eslint-disable-line @typescript-eslint/no-explicit-any

// The IAM action behind each `aws <service> <operation>` call. The CLI name is the operation in kebab case;
// the IAM prefix differs for s3api and the S3 lifecycle action drops "Bucket" and listing buckets is ListAllMyBuckets.
const SERVICE_PREFIX: Record<string, string> = { iam: "iam", cloudtrail: "cloudtrail", logs: "logs", s3api: "s3" };
const ACTION_NAME_OVERRIDE: Record<string, string> = { GetBucketLifecycleConfiguration: "GetLifecycleConfiguration", ListBuckets: "ListAllMyBuckets" };
function actionsCalledBy(source: string): string[] {
  const calls = [...source.matchAll(/aws\(\["([a-z0-9]+)", "([a-z-]+)"/g)];
  const actions = calls.map(([, service, op]) => {
    const operation = (op as string).split("-").map((w) => w[0]?.toUpperCase() + w.slice(1)).join("");
    return `${SERVICE_PREFIX[service as string] ?? `UNMAPPED-${service}`}:${ACTION_NAME_OVERRIDE[operation] ?? operation}`;
  });
  return [...new Set(actions)].sort();
}

describe("GitHub audit role bootstrap template", () => {
  it("trusts one repository and one environment through OIDC, never a branch wildcard", () => {
    expect(auditText).toContain("token.actions.githubusercontent.com:sub: !Sub repo:${GitHubRepository}:environment:${GitHubEnvironment}");
    expect(auditText).toContain("token.actions.githubusercontent.com:aud: sts.amazonaws.com");
    expect(auditText).toContain("sts:AssumeRoleWithWebIdentity");
    expect(auditText).not.toMatch(/StringLike/);
    expect(auditText).not.toMatch(/sub:.*\*/);
  });
  it("offers only the two environments the live-checks workflow can run in", () => {
    expect(audit.Parameters.GitHubEnvironment.AllowedValues).toEqual(["staging", "production"]);
  });
  it("hands the role's ARN out as AuditRoleArn", () => {
    expect(Object.keys(audit.Outputs)).toEqual(["AuditRoleArn"]);
    expect(audit.Resources.AuditRole.Type).toBe("AWS::IAM::Role");
  });
  it("creates no OIDC provider of its own: the deploy role stack owns the one provider an account can have", () => {
    expect(auditText).not.toMatch(/AWS::IAM::OIDCProvider/);
  });
  it("can only read: every action is a Get, List or Describe, with no wildcard", () => {
    expect(auditActions.length).toBeGreaterThan(0);
    for (const a of auditActions) expect(a, a).toMatch(/^[a-z0-9]+:(Get|List|Describe)[A-Za-z]+$/);
    expect(auditText).not.toMatch(/AdministratorAccess|PowerUserAccess|ReadOnlyAccess|SecurityAudit|ViewOnlyAccess|ManagedPolicyArns/);
    expect(auditText).not.toMatch(/AWS::IAM::User|AWS::IAM::AccessKey/);
  });
  it("grants exactly the actions the account checks call, so the two cannot drift apart", () => {
    const source = readFileSync(new URL("../src/live/account-checks.ts", import.meta.url), "utf8");
    const called = actionsCalledBy(source);
    expect(called.length).toBeGreaterThan(0);
    expect([...auditActions].sort()).toEqual(called);
  });
  it("makes the action derivation notice a call it cannot map", () => {
    expect(actionsCalledBy('aws(["ec2", "describe-vpcs"])')).toEqual(["UNMAPPED-ec2:DescribeVpcs"]);
    expect(actionsCalledBy('aws(["s3api", "get-bucket-lifecycle-configuration", "--bucket", b])')).toEqual(["s3:GetLifecycleConfiguration"]);
  });
});
