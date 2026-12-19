import { LocalProvider, runMessagingCycle } from "@newage/core/messaging";
import { ID } from "@newage/core/rbac";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { rpc, runKeys, serviceApi, tokens } from "./messaging-support";

// R1-M10 acceptance: a withdrawal cancels every queued send for that purpose in one job cycle. The profile is the probe fixture's L1, who
// agreed to be contacted (counselling_contact) through the account APL; the template is the fixture's approved WhatsApp one. Three messages are
// queued by L1's counsellor, and two for L2, who has not withdrawn. APL withdraws; one cycle then cancels L1's three, sends none of them, and leaves L2's alone.
type Send = { id: string; status: string; cancel_code: string | null };
const TEMPLATE = ID.template.wa;

async function queue(token: string, lead: string, n: number): Promise<void> {
  const keys = await runKeys();
  for (let i = 0; i < n; i += 1) {
    const vars = `\\x${(await keys.env.encrypt(JSON.stringify([`Name${i}`]), { field: "message_vars", subjectId: lead })).toString("hex")}`;
    const r = await rpc<{ queued: boolean; code?: string }>(token, "queue_message", { p_lead_id: lead, p_template_id: TEMPLATE, p_vars_enc: vars, p_var_count: 1 });
    expect(r.json, `queue ${i} for ${lead}`).toMatchObject({ queued: true });
  }
}
const sends = async (token: string, lead: string): Promise<Send[]> => (await rpc<Send[]>(token, "lead_sends", { p_lead_id: lead })).json;

describe("a withdrawal of consent", () => {
  it("cancels every queued send for that purpose in one job cycle, and nothing of the person's goes out", async () => {
    await queue(tokens.counsellor, ID.lead.L1, 3);
    await queue(tokens.teamLeader, ID.lead.L2, 2);
    expect((await sends(tokens.counsellor, ID.lead.L1)).filter((s) => s.status === "queued")).toHaveLength(3);

    // With nothing withdrawn the cancel step stops nothing.
    const api = serviceApi();
    expect((await api.cancelBlockedSends()).cancelled).toBe(0);

    // The account holder withdraws the consent. The ledger gets a new row; the sends are still queued until the job runs.
    const w = await rpc<{ status: string }>(tokens.applicant, "withdraw_consent", { p_lead_id: ID.lead.L1, p_purpose: "counselling_contact" });
    expect(w.json.status).toBe("withdrawn");
    expect((await sends(tokens.counsellor, ID.lead.L1)).filter((s) => s.status === "queued")).toHaveLength(3);

    // One cycle, with a provider that records what it is asked to send.
    const local = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });
    const keys = await runKeys();
    const cycle = await runMessagingCycle({ api, ...keys, providers: local.providers() });
    expect(cycle.cancelled).toBe(3);
    expect(local.sent.filter((m) => m.channel === "whatsapp" && m.templateName === "application_update" && m.variables?.[0]?.startsWith("Name"))).toEqual([]);

    const after = await sends(tokens.counsellor, ID.lead.L1);
    expect(after).toHaveLength(3);
    expect(after.every((s) => s.status === "cancelled" && s.cancel_code === "withdrawn")).toBe(true);
    // The other person, who did not withdraw, was not touched by the withdrawal.
    expect((await sends(tokens.teamLeader, ID.lead.L2)).some((s) => s.cancel_code === "withdrawn")).toBe(false);
    // A second cycle finds nothing more to cancel.
    expect((await api.cancelBlockedSends()).cancelled).toBe(0);
  });

  it("is not something a stranger can do for the person", async () => {
    const r = await rpc<{ status: string }>(tokens.counsellor, "withdraw_consent", { p_lead_id: ID.lead.L1, p_purpose: "counselling_contact" });
    expect(r.json.status).toBe("denied");
  });
});
