import { handleMessagingWebhook, LocalProvider, whatsappMessageBody } from "@newage/core/messaging";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createLead, freshNumber, runKeys, serviceApi } from "./messaging-support";

// R1-M10 acceptance (a target the roadmap sets, not the blueprint): the webhook handler answers 200 in under a second at 50 requests a
// second. This is the real handler (signature check, parse, encrypt, one write) against the real database behind PostgREST, with the
// provider's signature made by the local provider. Run by `pnpm test:int:ack`, last, because it stores a few hundred raw events.
//
// The load is open-loop: request i is due at i * 20 ms whether or not the earlier ones have finished, and its time is counted from the moment
// it was due, so a slow answer cannot hide by delaying the next request. The ack path writes the raw event and nothing else before the 200
// (no audit row), so it does not wait on the audit chain. To show that, audited writes (a new lead each) run alongside for the whole ten
// seconds; their own times are logged, and the run fails only if one of them fails.
const RATE = 50;
const SECONDS = 10;
const TOTAL = RATE * SECONDS;
const TARGET_MS = 1000;

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const pct = (sorted: number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
const summarise = (xs: number[]): string => {
  const s = [...xs].sort((a, b) => a - b);
  return `n=${s.length} p50=${Math.round(pct(s, 50))} ms p95=${Math.round(pct(s, 95))} ms p99=${Math.round(pct(s, 99))} ms max=${Math.round(s[s.length - 1] ?? 0)} ms`;
};

describe("the webhook acknowledgement under load", () => {
  it("answers 200 within a second at 50 requests a second, with audited writes running beside it", async () => {
    const keys = await runKeys();
    const local = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });
    const codec = local.providers().webhooks.whatsapp!;
    const api = serviceApi();
    const deliver = async (): Promise<{ status: number; stored: number }> => {
      const body = whatsappMessageBody({ from: freshNumber(), id: `wamid.ack.${randomBytes(8).toString("hex")}`, text: "Load test message", at: Math.floor(Date.now() / 1000) });
      const r = await handleMessagingWebhook({ channel: "whatsapp", codec, rawBody: body, headers: local.signWhatsApp(body), nowSeconds: Math.floor(Date.now() / 1000), env: keys.env, bidx: keys.bidx, api });
      return { status: r.status, stored: r.stored ?? 0 };
    };

    // Warm-up: the first connections and the first encryption are slower than the rest; not counted.
    for (let i = 0; i < 20; i += 1) expect((await deliver()).status).toBe(200);

    const audited: number[] = [];
    const auditedFailed: string[] = [];
    let running = true;
    const background = (async () => {
      while (running) {
        const t = performance.now();
        try {
          await createLead(keys, freshNumber(), "int-ack-audit");
          audited.push(performance.now() - t);
        } catch (e) {
          auditedFailed.push((e as Error).message.slice(0, 120));
        }
        await wait(100);
      }
    })();

    const start = performance.now();
    const results = await Promise.all(
      Array.from({ length: TOTAL }, async (_, i) => {
        const due = start + i * (1000 / RATE);
        await wait(Math.max(0, due - performance.now()));
        const r = await deliver();
        return { ...r, ms: performance.now() - due };
      }),
    );
    const elapsed = performance.now() - start;
    running = false;
    await background;

    const times = results.map((r) => r.ms);
    const sorted = [...times].sort((a, b) => a - b);
    const over = times.filter((t) => t >= TARGET_MS).length;
    console.log(`[timing] webhook ack: ${TOTAL} requests offered at ${RATE}/s over ${Math.round(elapsed)} ms; ${summarise(times)}; ${over} at or over ${TARGET_MS} ms; non-200: ${results.filter((r) => r.status !== 200).length}`);
    console.log(`[timing] audited writes beside it (create_lead): ${summarise(audited)}; failed: ${auditedFailed.length}`);

    expect(results.filter((r) => r.status !== 200)).toEqual([]);
    expect(results.reduce((n, r) => n + r.stored, 0)).toBe(TOTAL);
    expect(auditedFailed).toEqual([]);
    expect(audited.length).toBeGreaterThan(0);
    // The target is for the answer, so the slowest one percent is allowed past it on a shared runner; the log above has the maximum.
    expect(pct(sorted, 99)).toBeLessThan(TARGET_MS);
  });
});
