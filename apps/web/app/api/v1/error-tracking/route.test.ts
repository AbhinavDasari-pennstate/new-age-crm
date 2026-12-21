import { afterEach, describe, expect, it } from "vitest";
import { GET } from "./route";

// The browser asks for the college's public error tracking address only after its first error (browser-loader.ts). The route
// is dynamic, so the root layout can stay static: a layout that reads the environment makes every page render per request.
const SAVED = { ...process.env };
afterEach(() => {
  for (const k of ["GLITCHTIP_DSN", "GLITCHTIP_PUBLIC_DSN", "NEWAGE_ENV", "RELEASE", "COLLEGE_ID"]) delete process.env[k];
  Object.assign(process.env, SAVED);
});

describe("GET /api/v1/error-tracking", () => {
  it("answers 404 with no body when the college has no error tracker", async () => {
    delete process.env.GLITCHTIP_DSN;
    delete process.env.GLITCHTIP_PUBLIC_DSN;
    const res = await GET();
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("");
    expect(res.headers.get("cache-control")).toBe("no-store, private");
  });

  it("answers with the public address, environment, release and college, and nothing else", async () => {
    process.env.GLITCHTIP_DSN = "http://internal.example/1";
    process.env.GLITCHTIP_PUBLIC_DSN = "https://k@errors.college.example/1";
    process.env.NEWAGE_ENV = "staging";
    process.env.RELEASE = "sha-abc1234";
    process.env.COLLEGE_ID = "demo";
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    expect(await res.json()).toEqual({ dsn: "https://k@errors.college.example/1", environment: "staging", release: "sha-abc1234", collegeId: "demo" });
  });

  it("reads the environment on each request, not once at build", async () => {
    process.env.GLITCHTIP_DSN = "https://k@one.example/1";
    expect(((await (await GET()).json()) as { dsn: string }).dsn).toBe("https://k@one.example/1");
    process.env.GLITCHTIP_DSN = "https://k@two.example/1";
    expect(((await (await GET()).json()) as { dsn: string }).dsn).toBe("https://k@two.example/1");
  });
});
