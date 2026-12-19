import type { BlindIndexer } from "../crypto/contact";
import type { Envelope } from "../crypto/envelope";
import type { MessagingApi } from "./api";
import { processInbound, type InboundSummary } from "./inbound";
import type { MessagingProviders } from "./provider";
import { MessageSender, type SendSummary } from "./send";

// One pass of the messaging job. The order is the point:
//   1. cancel what is no longer lawful (a withdrawal, a template switched off, a closed window), so a withdrawal reaches every
//      queued send in the same cycle that sees it, before anything is claimed;
//   2. apply the inbound events the handler stored;
//   3. send what is due (not at all when no provider is configured: nothing is claimed, so nothing is marked as sending);
//   4. adopt or purge the unknown senders whose hold is over.
// A step that fails is reported and the others still run: a provider outage must not stop a withdrawal from being honoured.

export type CycleSummary = { cancelled: number; inbound: InboundSummary | null; sends: SendSummary | null; adopted: number; purged: number; errors: string[] };

/** `onError` is told which step failed and why, for the caller's log; the summary keeps only the step names. */
export async function runMessagingCycle(d: { api: MessagingApi; env: Envelope; bidx: BlindIndexer; providers: MessagingProviders | null; withdraw?: { baseUrl: string; secret: string }; now?: Date; onError?: (step: string, err: unknown) => void }): Promise<CycleSummary> {
  const out: CycleSummary = { cancelled: 0, inbound: null, sends: null, adopted: 0, purged: 0, errors: [] };
  const step = async (name: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (e) {
      out.errors.push(name);
      d.onError?.(name, e);
    }
  };
  await step("cancel", async () => {
    out.cancelled = (await d.api.cancelBlockedSends(d.now)).cancelled;
  });
  await step("inbound", async () => {
    out.inbound = await processInbound({ api: d.api, env: d.env, bidx: d.bidx, ...(d.now ? { now: d.now } : {}) });
  });
  if (d.providers) {
    const sender = new MessageSender({ api: d.api, env: d.env, providers: d.providers, ...(d.withdraw ? { withdraw: d.withdraw } : {}) });
    await step("send", async () => {
      out.sends = await sender.run(20, d.now);
    });
  }
  await step("purge", async () => {
    const r = await d.api.purgeUnknownSenders(d.now);
    out.adopted = r.adopted;
    out.purged = r.purged;
  });
  return out;
}
