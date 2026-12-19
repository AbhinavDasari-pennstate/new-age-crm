import { leaksIn, piiCorpus } from "@newage/core/pii-corpus";
import { MAX_BODY_BYTES } from "@newage/core/supabase-drain";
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

// A request body that arrives as a stream with no content-length, the way a chunked upload does. `pulled` counts the bytes
// the route actually took from it; `cancelled` says whether it was told to stop. Nothing is read until the route asks.
const CHUNK = 64 * 1024;
// Large enough to show a route that reads it all (16 MiB, 8 times the cap), small enough that a broken route still finishes the test.
const BIG = 16 * 1024 * 1024;
function streamed(total: number, payload?: Uint8Array) {
  const state = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (payload) {
          if (state.pulled >= payload.byteLength) return controller.close();
          const next = payload.subarray(state.pulled, state.pulled + CHUNK);
          state.pulled += next.byteLength;
          return controller.enqueue(next);
        }
        if (state.pulled >= total) return controller.close();
        state.pulled += CHUNK;
        controller.enqueue(new Uint8Array(CHUNK).fill(0x20));
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  const send = (headers: Record<string, string>) =>
    POST(new Request("https://app.test/api/v1/hooks/supabase-logs", { method: "POST", body, headers, duplex: "half" } as RequestInit & { duplex: "half" }));
  return { state, send };
}

describe("a body that arrives as a stream with no declared size", () => {
  it("is not read at all when the token is wrong or missing: a 400 MB upload costs one 401", async () => {
    const wrong: Record<string, string>[] = [{}, { authorization: "Bearer nope" }, { authorization: `Basic ${TOKEN}` }];
    for (const headers of wrong) {
      const s = streamed(BIG);
      expect((await s.send(headers)).status).toBe(401);
      expect(s.state.pulled).toBe(0);
    }
  });

  it("is not read when the collector is off: no token configured", async () => {
    vi.stubEnv("LOG_DRAIN_TOKEN", "");
    const s = streamed(BIG);
    expect((await s.send({ authorization: `Bearer ${TOKEN}` })).status).toBe(503);
    expect(s.state.pulled).toBe(0);
  });

  it("is cut off at the cap with a 413, and the rest is never taken", async () => {
    const s = streamed(BIG);
    const res = await s.send({ authorization: `Bearer ${TOKEN}` });
    expect(res.status).toBe(413);
    expect(s.state.pulled).toBeGreaterThan(MAX_BODY_BYTES);
    expect(s.state.pulled).toBeLessThanOrEqual(MAX_BODY_BYTES + 2 * CHUNK);
    expect(s.state.cancelled).toBe(true);
    expect(written).toEqual([]);
  });

  it("is read to the end and handled when it is under the cap", async () => {
    const payload = new TextEncoder().encode(JSON.stringify([EVENT]));
    const s = streamed(0, payload);
    const res = await s.send({ authorization: `Bearer ${TOKEN}` });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, skipped: 0 });
    expect(s.state.pulled).toBe(payload.byteLength);
    expect(leaksIn(written.join(""), corpus)).toEqual([]);
  });

  it("takes a body of exactly the cap and refuses one byte more", async () => {
    const exact = new Uint8Array(MAX_BODY_BYTES).fill(0x20);
    const ok = await streamed(0, exact).send({ authorization: `Bearer ${TOKEN}` });
    expect(ok.status).toBe(400); // blanks are not a batch of events, which is the body check, not the size check
    const over = await streamed(0, new Uint8Array(MAX_BODY_BYTES + 1).fill(0x20)).send({ authorization: `Bearer ${TOKEN}` });
    expect(over.status).toBe(413);
  });
});
