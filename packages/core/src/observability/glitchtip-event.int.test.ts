import { execFile } from "node:child_process";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeGlitchtip, type FakeGlitchtip } from "./fake-glitchtip";
import { leaksIn, piiCorpus } from "./pii-corpus";

// Roadmap R1-M2: errors thrown in web, worker and browser arrive with no request body and no local variables.
// Each case runs a real process (fixtures/throw.ts) with the real Sentry SDK pointed at a local stand-in for GlitchTip, so
// what is checked is the bytes the SDK put on the wire. GlitchTip itself does not exist yet; nothing here proves how it
// stores or shows an event. A "raw" run of the same fixture, with the SDK's personal-data features switched on, shows the
// test can see a leak, so a clean result for ours means something.

const ROOT = path.resolve(__dirname, "../../../..");
const FIXTURE = path.join(__dirname, "fixtures/throw.ts");
const corpus = piiCorpus();
const payload = { name: corpus.names[0]!, phone: corpus.phones[0]!, email: corpus.emails[0]!, dob: corpus.dobs[1]!, whatsapp: corpus.whatsapp[0]!, token: corpus.tokens[3]! };

let fake: FakeGlitchtip;
beforeAll(async () => {
  fake = await startFakeGlitchtip();
});
afterAll(async () => {
  await fake.stop();
});

function run(role: "web" | "worker" | "browser", mode: "ours" | "raw"): Promise<{ code: number | null; stderr: string }> {
  fake.clear();
  return new Promise((resolve) => {
    execFile(process.execPath, ["--import", "tsx", FIXTURE, role, mode], { cwd: ROOT, env: { ...process.env, GLITCHTIP_DSN: fake.dsn, PII_PAYLOAD: JSON.stringify(payload) }, timeout: 45_000 }, (error, _stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stderr });
    });
  });
}

const deepKeys = (v: unknown, found: Set<string> = new Set()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => deepKeys(x, found));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      found.add(k);
      deepKeys(x, found);
    }
  }
  return found;
};

describe("the control: the SDK with its personal-data features on", () => {
  for (const role of ["web", "worker", "browser"] as const) {
    it(`leaks the person from ${role}, so the checks below can fail`, async () => {
      const r = await run(role, "raw");
      expect(r.code, r.stderr).toBe(0);
      const events = fake.events();
      expect(events.length).toBeGreaterThanOrEqual(1);
      const raw = fake.envelopes().map((e) => e.raw).join("\n");
      expect(leaksIn(raw, corpus).length).toBeGreaterThan(5);
      const keys = deepKeys(events);
      expect(keys.has("user")).toBe(true);
      expect(keys.has("extra")).toBe(true);
      // The request body and the local variables are the two the acceptance names.
      if (role === "web") {
        expect(JSON.stringify(events)).toContain(corpus.whatsapp[0]); // request.data
        expect(JSON.stringify(events)).toContain('"vars"');
      }
      if (role === "worker") expect(keys.has("vars")).toBe(true);
    }, 60_000);
  }
});

describe("ours: what the product sends", () => {
  for (const role of ["web", "worker", "browser"] as const) {
    it(`sends the ${role} error with no request body, no local variables and none of the person`, async () => {
      const r = await run(role, "ours");
      expect(r.code, r.stderr).toBe(0);
      const envelopes = fake.envelopes();
      const events = fake.events();
      expect(envelopes).toHaveLength(1);
      expect(events).toHaveLength(1);

      const raw = envelopes.map((e) => e.raw).join("\n");
      expect(leaksIn(raw, corpus)).toEqual([]);

      const keys = deepKeys(events);
      for (const banned of ["vars", "data", "cookies", "headers", "query_string", "user", "extra", "breadcrumbs", "context_line", "pre_context", "post_context", "server_name"]) {
        expect(keys.has(banned), banned).toBe(false);
      }

      const e = events[0]!;
      expect(e.level).toBe("error");
      expect(e.environment).toBe("staging");
      expect(e.release).toBe("sha-abc1234");
      expect(e.exception.values[0].type).toBe("Error");
      expect(e.exception.values[0].value).toBe("[message withheld]");
      expect(e.exception.values[0].stacktrace.frames.length).toBeGreaterThan(0);
      expect(e.tags.service).toBe(role);
      if (role === "web") {
        expect(e.tags.route).toBe("/api/v1/enquiry/start");
        expect(e.tags.routeType).toBe("route");
      }
      if (role === "browser") expect(e.request).toEqual({ method: "GET", url: "https://college.example/enquire" });
    }, 60_000);
  }

  it("nothing but the error envelope leaves: no session, no client report, no transaction", async () => {
    await run("web", "ours");
    const types = fake.envelopes().flatMap((e) => e.items.map((i) => i.type));
    expect(types).toEqual(["event"]);
  }, 60_000);
});
