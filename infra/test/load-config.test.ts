import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateCollege } from "../src/college-config";
import { loadInfraConfig } from "../src/load-config";
import { synthToDir } from "../src/synth";
import { exampleCollege } from "../src/example-config";

vi.setConfig({ testTimeout: 60_000 });

const dirs: string[] = [];
function root(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "infra-config-"));
  dirs.push(dir);
  mkdirSync(join(dir, "colleges"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(body));
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const college = { ...exampleCollege("one"), deployTo: ["staging", "production"] };
const env = { IMAGE_TAG: "sha-abc1234", ORIGIN_VERIFY_SECRET_FAKE_ONE: "x".repeat(40) };

describe("loadInfraConfig", () => {
  it("plans nothing when no environment or college is configured", () => {
    expect(loadInfraConfig({}, root({}))).toEqual({ environments: [], deployments: [] });
  });

  it("skips example files and reads one deployment per environment", () => {
    const dir = root({ "environments.json": [], "colleges/_example.json": { broken: true }, "colleges/fake-one.json": college });
    const cfg = loadInfraConfig(env, dir);
    expect(cfg.deployments.map((d) => `${d.college.id}/${d.environment}`)).toEqual(["fake-one/staging", "fake-one/production"]);
    expect(cfg.deployments[0]).toMatchObject({ imageTag: "sha-abc1234", originVerifySecret: "x".repeat(40) });
  });

  it("takes origin secrets from one JSON map as well", () => {
    const dir = root({ "colleges/fake-one.json": college });
    const cfg = loadInfraConfig({ IMAGE_TAG: "t", ORIGIN_VERIFY_SECRETS: JSON.stringify({ "fake-one": "y".repeat(40) }) }, dir);
    expect(cfg.deployments[0]?.originVerifySecret).toBe("y".repeat(40));
  });

  it("fails when a college's origin secret or the image tag is missing", () => {
    const dir = root({ "colleges/fake-one.json": college });
    expect(() => loadInfraConfig({ IMAGE_TAG: "t" }, dir)).toThrow(/no origin secret/);
    expect(() => loadInfraConfig({ ORIGIN_VERIFY_SECRET_FAKE_ONE: "x".repeat(40) }, dir)).toThrow(/IMAGE_TAG/);
  });

  it("fails when the file name is not the college id or the config is invalid", () => {
    expect(() => loadInfraConfig(env, root({ "colleges/other.json": college }))).toThrow(/file name must be the college id/);
    expect(() => loadInfraConfig(env, root({ "colleges/fake-one.json": { ...college, domain: "https://x" } }))).toThrow(/bare lower-case hostname/);
    expect(() => loadInfraConfig(env, root({ "colleges/fake-one.json": { ...college, deployTo: [] } }))).toThrow(/deployTo/);
    expect(() => loadInfraConfig(env, root({ "colleges/fake-one.json": { ...college, deployTo: ["qa"] } }))).toThrow(/deployTo/);
  });

  it("ships an example college file that passes validation", () => {
    const { deployTo, ...example } = JSON.parse(readFileSync(new URL("../colleges/_example.json", import.meta.url), "utf8"));
    expect(deployTo).toEqual(["staging", "production"]);
    expect(validateCollege(example)).toEqual([]);
  });
});

describe("synth", () => {
  it("writes CloudFormation templates for the example plan without credentials", () => {
    const out = mkdtempSync(join(tmpdir(), "infra-synth-"));
    dirs.push(out);
    const stacks = synthToDir(out, { example: true });
    expect(stacks).toEqual(expect.arrayContaining(["newage-fake-one-production", "newage-fake-two-production", "newage-baseline-111111111111", "newage-platform-production"]));
    const templates = readdirSync(out).filter((f) => f.endsWith(".template.json"));
    expect(templates.length).toBe(stacks.length);
  });
});
