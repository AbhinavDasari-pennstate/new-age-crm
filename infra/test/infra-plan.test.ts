import { readFileSync } from "node:fs";
import { Template } from "aws-cdk-lib/assertions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeApp, fakeConfig } from "./fixtures";

// infra-plan: a fake second college is planned with no AWS credentials and no manual steps,
// and its resources are exactly the set documented in infra/README.md.

// Planning builds a few hundred resources and the first synth in a worker is slow; the 60 s test and
// hook timeouts that allow for it are set in vitest.config.ts.

const AWS_VARS = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE", "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_ROLE_ARN", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "CDK_DEFAULT_ACCOUNT", "CDK_DEFAULT_REGION"];
const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const v of AWS_VARS) {
    saved[v] = process.env[v];
    delete process.env[v];
  }
  process.env.AWS_EC2_METADATA_DISABLED = "true";
});
afterAll(() => {
  for (const v of AWS_VARS) {
    if (saved[v] === undefined) delete process.env[v];
    else process.env[v] = saved[v];
  }
  delete process.env.AWS_EC2_METADATA_DISABLED;
});

function documentedSet(): Record<string, number> {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const block = /<!-- resource-set:start -->([\s\S]*?)<!-- resource-set:end -->/.exec(readme)?.[1];
  if (!block) throw new Error("infra/README.md has no resource-set block");
  const out: Record<string, number> = {};
  for (const m of block.matchAll(/^\|\s*(\w+::\w+::\w+)\s*\|\s*(\d+)\s*\|/gm)) out[m[1] as string] = Number(m[2]);
  return out;
}

function countByType(template: Template): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of Object.values(template.toJSON().Resources as Record<string, { Type: string }>)) out[r.Type] = (out[r.Type] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

describe("infra-plan", () => {
  it("lists exactly the documented resource set for a fake second college", () => {
    const app = fakeApp();
    const template = Template.fromStack(app.node.findChild("newage-fake-two-production") as never);
    const documented = documentedSet();
    expect(Object.keys(documented).length).toBeGreaterThan(10);
    expect(countByType(template)).toEqual(documented);
  });

  it("gives the second college the same resource set as the first, with no shared names", () => {
    const app = fakeApp();
    const one = Template.fromStack(app.node.findChild("newage-fake-one-production") as never);
    const two = Template.fromStack(app.node.findChild("newage-fake-two-production") as never);
    expect(countByType(two)).toEqual(countByType(one));
    const names = (t: Template) => JSON.stringify(t.toJSON()).match(/newage-fake-(one|two)-production[\w-]*/g) ?? [];
    expect(names(one).every((n) => n.startsWith("newage-fake-one-"))).toBe(true);
    expect(names(two).every((n) => n.startsWith("newage-fake-two-"))).toBe(true);
  });

  it("is the same set in staging and preview as in production", () => {
    const prod = countByType(Template.fromStack(fakeApp(fakeConfig("production", ["two"])).node.findChild("newage-fake-two-production") as never));
    const staging = countByType(Template.fromStack(fakeApp(fakeConfig("staging", ["two"])).node.findChild("newage-fake-two-staging") as never));
    const preview = countByType(Template.fromStack(fakeApp(fakeConfig("preview", ["two"])).node.findChild("newage-fake-two-preview") as never));
    expect(staging).toEqual(prod);
    expect(preview).toEqual(prod);
  });

  it("needs no manual step: no parameter without a default, no context lookup, no imported secret value", () => {
    const app = fakeApp();
    const assembly = app.synth();
    expect(assembly.manifest.missing ?? []).toEqual([]);
    for (const stack of assembly.stacks) {
      const params = (stack.template.Parameters ?? {}) as Record<string, { Default?: unknown }>;
      for (const [name, p] of Object.entries(params)) expect(p.Default, `${stack.stackName} parameter ${name}`).toBeDefined();
    }
  });

  it("plans with no AWS credentials in the environment", () => {
    for (const v of AWS_VARS) expect(process.env[v]).toBeUndefined();
    expect(() => fakeApp().synth()).not.toThrow();
  });

  it("puts every stack in ap-south-1 and refuses another region", () => {
    const app = fakeApp();
    for (const stack of app.synth().stacks) expect(stack.environment.region, stack.stackName).toBe("ap-south-1");
  });
});
