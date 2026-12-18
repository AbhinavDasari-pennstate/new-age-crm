import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { liveGate } from "./live/gate";

describe("liveGate", () => {
  it("skips without an explicit opt-in, even when AWS credentials exist", () => {
    const g = liveGate("aws", { AWS_ACCESS_KEY_ID: "x" });
    expect(g).toMatchObject({ run: false, required: false });
    expect(g.why).toMatch(/LIVE_AWS=1/);
  });
  it("skips when opted in but no credential is configured", () => {
    expect(liveGate("aws", { LIVE_AWS: "1" }).run).toBe(false);
  });
  it("runs only with the opt-in and a credential source", () => {
    for (const v of ["AWS_ACCESS_KEY_ID", "AWS_PROFILE", "AWS_WEB_IDENTITY_TOKEN_FILE"]) expect(liveGate("aws", { LIVE_AWS: "1", [v]: "x" }).run, v).toBe(true);
  });
  it("marks a run as required when REQUIRE_LIVE_AWS=1, so a missing credential fails instead of skipping", () => {
    expect(liveGate("aws", { REQUIRE_LIVE_AWS: "1" })).toMatchObject({ run: false, required: true });
    expect(liveGate("supabase", { REQUIRE_LIVE_AWS: "1" })).toMatchObject({ run: false, required: true });
  });
  it("needs both an opt-in and a token for the Supabase checks", () => {
    expect(liveGate("supabase", { LIVE_SUPABASE: "1" }).run).toBe(false);
    expect(liveGate("supabase", { SUPABASE_ACCESS_TOKEN: "t" }).run).toBe(false);
    expect(liveGate("supabase", { LIVE_SUPABASE: "1", SUPABASE_ACCESS_TOKEN: "t" }).run).toBe(true);
  });
});

describe("live tests cannot go green by accident", () => {
  const dir = new URL("./live/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".int.test.ts"));
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

  it("has the live test files the roadmap names", () => {
    expect(files).toEqual(expect.arrayContaining(["edge-cache.int.test.ts", "account-checks.int.test.ts", "bedrock-smoke.int.test.ts", "break-glass-drill.int.test.ts", "supabase-org.int.test.ts"]));
  });
  for (const f of files) {
    it(`${f} registers its tests only inside liveSuite`, () => {
      const text = readFileSync(new URL(f, dir), "utf8");
      expect(text).toMatch(/^liveSuite\(/m);
      // Nothing at column zero may register a test outside the gate.
      expect(text).not.toMatch(/^(describe|it|test)[(.]/m);
    });
    it(`${f} is listed in the README as not run until AWS access exists`, () => {
      const section = /## Runs only after AWS access exists([\s\S]*?)(?=\n## |$)/.exec(readme)?.[1] ?? "";
      expect(section).toContain(f);
    });
  }
});
