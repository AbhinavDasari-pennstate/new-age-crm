import { describe, expect, it } from "vitest";
import { createLogger } from "./logger";
import { leaksIn, piiCorpus } from "./pii-corpus";
import { createPublicCounts } from "./public-counts";

// Roadmap R1-M2: cookieless aggregate counts on public pages. A count is a route and a number: no id, no address, no agent.
const corpus = piiCorpus();

function setup() {
  const lines: string[] = [];
  const log = createLogger({ sink: (l) => void lines.push(l), now: () => new Date("2026-12-19T05:00:00.000Z"), base: { service: "web" } });
  return { lines, counts: createPublicCounts({ log, flushMs: 0 }) };
}

describe("public page counts", () => {
  it("adds up views per route and writes one line per route when flushed", () => {
    const { lines, counts } = setup();
    for (const p of ["/", "/", "/programmes", "/programmes/bsc-physics", "/enquire", "/enquire", "/enquire"]) counts.count(p);
    expect(counts.flush()).toBe(4);
    const rows = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(rows.map((r) => [r.route, r.count])).toEqual([["/", 2], ["/programmes", 1], ["/programmes/bsc-physics", 1], ["/enquire", 3]]);
    expect(rows.every((r) => r.event === "public.page_counts" && r.service === "web")).toBe(true);
    expect(counts.flush()).toBe(0);
  });

  it("does not count a parent or account page, and counts a route only as a template", () => {
    const { lines, counts } = setup();
    for (const p of ["/parent/start", "/parent", "/account", "/account/consent", `/enquire?phone=${corpus.phones[0]}`, `/programmes/${corpus.emails[0]}`, `/x/${corpus.phones[1]}`, corpus.names[0]!, ""]) counts.count(p);
    counts.flush();
    const rows = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(rows.map((r) => r.route)).toEqual(["/enquire"]);
    expect(leaksIn(lines.join("\n"), corpus)).toEqual([]);
  });

  it("holds a bounded number of routes, so a crawler cannot grow it without end", () => {
    const { lines, counts } = setup();
    for (let i = 0; i < 2000; i++) counts.count(`/programmes/p${i}`);
    expect(counts.flush()).toBeLessThanOrEqual(200);
    expect(lines.length).toBeLessThanOrEqual(200);
  });
});
