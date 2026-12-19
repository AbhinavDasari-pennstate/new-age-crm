import { LocalProvider, runMessagingCycle } from "@newage/core/messaging";
import { ID } from "@newage/core/rbac";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { enquire, onCycleError, rpc, runKeys, serviceApi, settleFixture, tokens } from "./messaging-support";

// R1-M10 acceptance: a withdrawal cancels every queued send for that purpose in one job cycle. Two people enquire the way the web does (an
// account, a profile with a phone, the consent to be contacted); the director queues three messages for the first and two for the second,
// from the fixture's approved WhatsApp template. The first withdraws. One cycle then cancels her three and sends none of them, and in the same
// cycle the second's two go out: the withdrawal reached exactly the person who made it.
type Send = { id: string; status: string; cancel_code: string | null };
const TEMPLATE = ID.template.wa;

async function queue(lead: string, prefix: string, n: number, keys: Awaited<ReturnType<typeof runKeys>>): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    const vars = `\\x${(await keys.env.encrypt(JSON.stringify([`${prefix}${i}`]), { field: "message_vars", subjectId: lead })).toString("hex")}`;
    const r = await rpc<{ queued: boolean; code?: string }>(tokens.director, "queue_message", { p_lead_id: lead, p_template_id: TEMPLATE, p_vars_enc: vars, p_var_count: 1 });
    expect(r.json, `queue ${i} for ${lead}`).toMatchObject({ queued: true });
  }
}
const sends = async (lead: string): Promise<Send[]> => (await rpc<Send[]>(tokens.director, "lead_sends", { p_lead_id: lead })).json;

describe("a withdrawal of consent", () => {
  it("cancels every queued send for that purpose in one job cycle, and nothing of the person's goes out", async () => {
    const api = serviceApi();
    const keys = await runKeys();
    // The fixture's own queued send is put aside, so what follows counts this test's sends only.
    await settleFixture(api);
    const leaving = await enquire(keys);
    const staying = await enquire(keys);

    await queue(leaving.leadId, "LeavingName", 3, keys);
    await queue(staying.leadId, "StayingName", 2, keys);
    expect((await sends(leaving.leadId)).filter((s) => s.status === "queued")).toHaveLength(3);
    expect((await sends(staying.leadId)).filter((s) => s.status === "queued")).toHaveLength(2);

    // With nothing withdrawn the cancel step stops nothing.
    expect((await api.cancelBlockedSends()).cancelled).toBe(0);

    // The account holder withdraws the consent. The ledger gets a new row; the sends are still queued until the job runs.
    const w = await rpc<{ status: string }>(leaving.token, "withdraw_consent", { p_lead_id: leaving.leadId, p_purpose: "counselling_contact" });
    expect(w.json.status).toBe("withdrawn");
    expect((await sends(leaving.leadId)).filter((s) => s.status === "queued")).toHaveLength(3);

    // One cycle, with a provider that records what it is asked to send.
    const local = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });
    const cycle = await runMessagingCycle({ api, ...keys, providers: local.providers(), onError: onCycleError });
    expect(cycle.errors).toEqual([]);
    expect(cycle.cancelled).toBe(3);
    expect(cycle.sends).toMatchObject({ sent: 2, failed: 0 });
    expect(local.sent.map((m) => m.to)).toEqual([staying.phone, staying.phone]);
    expect(local.sent.map((m) => m.variables?.[0]).sort()).toEqual(["StayingName0", "StayingName1"]);

    const after = await sends(leaving.leadId);
    expect(after).toHaveLength(3);
    expect(after.every((s) => s.status === "cancelled" && s.cancel_code === "withdrawn")).toBe(true);
    expect((await sends(staying.leadId)).map((s) => s.status)).toEqual(["sent", "sent"]);
    // A second cycle finds nothing more to cancel.
    expect((await api.cancelBlockedSends()).cancelled).toBe(0);
  });

  it("is not something a stranger can do for the person", async () => {
    const keys = await runKeys();
    const person = await enquire(keys);
    const r = await rpc<{ status: string }>(tokens.counsellor, "withdraw_consent", { p_lead_id: person.leadId, p_purpose: "counselling_contact" });
    expect(r.json.status).toBe("denied");
  });
});
