import { describe, expect, it } from "vitest";
import { allValues, leaksIn, piiCorpus } from "./pii-corpus";
import { redactText, redactUrl } from "./pii";

const corpus = piiCorpus();

describe("the corpus checker", () => {
  // The leak checks in every sink test are only as good as this function, so it is tested on its own.
  it("finds every value of the corpus in a line, however it is written", () => {
    for (const v of allValues(corpus)) expect(leaksIn(`{"msg":"${v}"}`, corpus), v).not.toEqual([]);
    expect(leaksIn("call 98765 43210 now", corpus)).not.toEqual([]);
    expect(leaksIn("PRIYA", corpus)).toEqual(["Priya"]);
    expect(leaksIn("dob 2006.03.14", corpus)).not.toEqual([]);
  });

  it("finds nothing in a clean line", () => {
    expect(leaksIn('{"ts":"2026-12-19T05:00:00.000Z","level":"info","event":"enquiry.received","leadId":"6f1c2b4e-9d3a-4e57-8a0b-1c2d3e4f5a6b","status":200}', corpus)).toEqual([]);
  });
});

describe("redactText", () => {
  it("takes out emails, phone numbers of every common shape, Aadhaar numbers, dates and tokens", () => {
    for (const v of [...corpus.emails, ...corpus.phones, ...corpus.aadhaar, ...corpus.dobs, ...corpus.tokens.slice(0, 4)]) {
      const out = redactText(`value ${v} here`);
      expect(leaksIn(out, { ...corpus, names: [], whatsapp: [] }), `${v} -> ${out}`).toEqual([]);
    }
  });

  it("takes the secret out of a query string in a message", () => {
    const out = redactText("GET /auth/callback?code=abc123def456&state=xyz failed; token=hunter22 password=letmein");
    expect(out).not.toMatch(/abc123def456|hunter22|letmein/);
  });

  it("leaves a plain engine message and an id alone", () => {
    expect(redactText("Cannot read properties of undefined (reading 'phone')")).toBe("Cannot read properties of undefined (reading 'phone')");
    expect(redactText("lead 6f1c2b4e-9d3a-4e57-8a0b-1c2d3e4f5a6b not found")).toBe("lead 6f1c2b4e-9d3a-4e57-8a0b-1c2d3e4f5a6b not found");
  });

  it("cuts a long message", () => {
    expect(redactText("a ".repeat(500)).length).toBeLessThanOrEqual(240);
  });
});

describe("redactUrl", () => {
  it("drops the query and the fragment and turns ids and numbers in the path into :id", () => {
    expect(redactUrl("https://college.example/auth/callback?code=abc&next=/staff#frag")).toBe("https://college.example/auth/callback");
    expect(redactUrl("/staff/leads/6f1c2b4e-9d3a-4e57-8a0b-1c2d3e4f5a6b/notes")).toBe("/staff/leads/:id/notes");
    expect(redactUrl("/api/v1/enquiry/9876543210")).toBe("/api/v1/enquiry/:id");
    expect(redactUrl("/programmes/bsc-physics?lang=hi")).toBe("/programmes/bsc-physics");
  });

  it("keeps nothing of an address that holds a person", () => {
    for (const v of [...corpus.emails, ...corpus.phones]) {
      const out = redactUrl(`https://college.example/staff/leads/${encodeURIComponent(v)}?x=${encodeURIComponent(v)}`);
      expect(leaksIn(out, { ...corpus, names: [], whatsapp: [], dobs: [], aadhaar: [], tokens: [] }), `${v} -> ${out}`).toEqual([]);
    }
  });

  it("returns a marker for something that is not an address", () => {
    expect(redactUrl("not a url with Priya Sharma 9876543210")).toBe("[address withheld]");
  });
});
