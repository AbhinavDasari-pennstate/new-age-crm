import { leaksIn, piiCorpus } from "@newage/core/pii-corpus";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const corpus = piiCorpus();
const TOKEN = `drain-${corpus.tokens[2]}`;
const EVENT = { id: "9b2e1c3d-4f5a-4b6c-8d7e-0a1b2c3d4e5f", timestamp: 1797656400000000, event_message: `login by ${corpus.names[0]} ${corpus.emails[0]}`, metadata: [{ action: "login", actor_id: "6f1c2b4e-9d3a-4e57-8a0b-1c2d3e4f5a6b", actor_username: corpus.emails[0], path: "/token", method: "POST", status: 200, request_id: "0f8fad5b-d9cb-469f-a165-70867728950e" }] };
const call = (body: string, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) => POST(new Request("https://app.test/api/v1/hooks/supabase-logs", { method: "POST", body, headers }));

let written: string[];
beforeEach(() => {
  written = [];
  vi.stubEnv("LOG_DRAIN_TOKEN", TOKEN);
  vi.stubEnv("NEWAGE_ENV", "staging");
  vi.stubEnv("COLLEGE_ID", "demo");
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("POST /api/v1/hooks/supabase-logs", () => {
  it("writes the event to stdout, which is the log group, as ids only", async () => {
    const res = await call(JSON.stringify([EVENT]));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, skipped: 0 });
    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0]!)).toMatchObject({ event: "supabase.auth.login", service: "collector", environment: "staging", collegeId: "demo", source: "supabase.auth", route: "/token", status: 200 });
    expect(leaksIn(written.join(""), corpus)).toEqual([]);
  });

  it("refuses without the token and writes nothing", async () => {
    expect((await call(JSON.stringify([EVENT]), {})).status).toBe(401);
    expect((await call(JSON.stringify([EVENT]), { authorization: "Bearer nope" })).status).toBe(401);
    expect(written).toEqual([]);
  });

  it("is off when LOG_DRAIN_TOKEN is not set", async () => {
    vi.stubEnv("LOG_DRAIN_TOKEN", "");
    expect((await call(JSON.stringify([EVENT]))).status).toBe(503);
    expect(written).toEqual([]);
  });

  it("refuses a body whose declared size is over the cap before reading it", async () => {
    const res = await POST(new Request("https://app.test/api/v1/hooks/supabase-logs", { method: "POST", body: "[]", headers: { authorization: `Bearer ${TOKEN}`, "content-length": String(50 * 1024 * 1024) } }));
    expect(res.status).toBe(413);
  });
});
