import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The image holds the whole app, so these are the properties that must never regress.
// Whether it builds is checked by the staging deploy, which needs Docker and AWS.
const root = new URL("../../", import.meta.url);
const dockerfile = readFileSync(new URL("Dockerfile", root), "utf8");
const ignore = readFileSync(new URL(".dockerignore", root), "utf8");

describe("Dockerfile", () => {
  it("installs from the lockfile only", () => {
    expect(dockerfile).toMatch(/pnpm install --frozen-lockfile/);
  });
  it("runs as the non-root node user", () => {
    expect(dockerfile.trim().split("\n").filter((l) => /^USER /.test(l)).pop()).toBe("USER node");
  });
  it("serves the standalone web build on the port ECS maps", () => {
    expect(dockerfile).toMatch(/EXPOSE 3000/);
    expect(dockerfile).toMatch(/\.next\/standalone/);
    expect(dockerfile).toMatch(/CMD \["node", "\/app\/web\/apps\/web\/server\.js"\]/);
  });
  it("never copies an env file or bakes in a secret", () => {
    expect(dockerfile).not.toMatch(/\.env|SECRET|PASSWORD|KEY=/i);
  });
  it("keeps git history, env files and plans out of the build context", () => {
    for (const entry of [".git", "**/.env", "plan", "**/node_modules"]) expect(ignore.split("\n")).toContain(entry);
  });
});

describe("the ECS commands match the image layout", () => {
  const service = readFileSync(new URL("infra/src/service.ts", root), "utf8");
  it("starts web and worker from the paths the Dockerfile creates", () => {
    expect(service).toContain('command: ["node", "/app/web/apps/web/server.js"]');
    expect(service).toContain('command: ["node", "--import", "tsx", "apps/worker/src/index.ts"]');
    expect(dockerfile).toContain("WORKDIR /app/worker");
    expect(dockerfile).toContain("/repo/apps/worker ./apps/worker");
  });
});
