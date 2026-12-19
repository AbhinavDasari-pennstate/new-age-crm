import { describe, expect, it } from "vitest";
import { runMessagingCycle } from "./cycle";
import { LocalProvider } from "./local-provider";
import { claimed, StubApi, template, testCrypto, testSecret } from "./test-support";

describe("one pass of the messaging job", () => {
  it("cancels what is no longer lawful before it claims anything", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.cancelled = 3;
    const providers = new LocalProvider({ webhookSecret: testSecret() }).providers();
    const r = await runMessagingCycle({ api, ...c, providers });
    expect(r.cancelled).toBe(3);
    expect(api.calls).toEqual(["cancelBlockedSends", "claimInbound", "claimSends", "purgeUnknownSenders"]);
  });

  it("claims no send at all when no provider is configured, and still honours a withdrawal and the hold", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.sends = [await claimed(c.env, { template: template(), values: ["Asha"] })];
    const r = await runMessagingCycle({ api, ...c, providers: null });
    expect(api.claimed).toBe(0);
    expect(api.calls).toEqual(["cancelBlockedSends", "claimInbound", "purgeUnknownSenders"]);
    expect(r.sends).toBeNull();
  });

  it("goes on with the other steps when one fails, and reports which", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.failing.add("claimSends");
    const providers = new LocalProvider({ webhookSecret: testSecret() }).providers();
    const r = await runMessagingCycle({ api, ...c, providers });
    expect(r.errors).toEqual(["send"]);
    expect(api.calls).toContain("purgeUnknownSenders");
  });

  it("tells the caller which step failed and with what, so a log can say why", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.failing.add("claimInbound");
    const seen: { step: string; err: unknown }[] = [];
    await runMessagingCycle({ api, ...c, providers: null, onError: (step, err) => seen.push({ step, err }) });
    expect(seen.map((s) => s.step)).toEqual(["inbound"]);
    expect(seen[0]?.err).toBeInstanceOf(Error);
  });

  it("still cancels when the inbound step fails: a withdrawal does not wait on a bad event", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.cancelled = 2;
    api.failing.add("claimInbound");
    const r = await runMessagingCycle({ api, ...c, providers: null });
    expect(r).toMatchObject({ cancelled: 2, errors: ["inbound"] });
  });

  it("sends what the claim returned and reports it", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    const local = new LocalProvider({ webhookSecret: testSecret() });
    api.sends = [await claimed(c.env, { template: template(), values: ["Asha"] })];
    const r = await runMessagingCycle({ api, ...c, providers: local.providers() });
    expect(r.sends).toMatchObject({ sent: 1 });
    expect(local.sent).toHaveLength(1);
  });
});
