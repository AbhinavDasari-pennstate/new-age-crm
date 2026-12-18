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
