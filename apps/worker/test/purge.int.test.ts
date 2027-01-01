import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonKey, apiUrl, auditRows, createEnquiry, DIR, DPO, rpc, serviceKey, staffToken, svc, type Enquiry } from "./privacy-support";

// R1-M12 acceptance: the nightly purge on a fake clock. It waits for the one-year floor, skips a profile under a legal hold, sends the
// 48 hour notice before it deletes a lead that has aged out, and writes audit rows. The clock is the p_now argument of api.svc_purge_run,
// so a night is any day the test says. Every run is limited to this test's own profiles (p_only), so nothing else in the shared database
// is touched. Needs the local stack and the probe fixture, like the PostgREST probe.
const dpo = staffToken(DPO);
const dir = staffToken(DIR);
const DAY = 86_400_000;
const at = (days: number): string => new Date(Date.now() + days * DAY).toISOString();

type Purge = { queued_notices: number; deleted_by_retention: number; deleted_by_erasure: number; skipped_for_hold: number; waiting_for_notice: number };
const purge = async (days: number, only: string[]): Promise<Purge> => {
  const r = await svc<Purge>("svc_purge_run", { p_now: at(days), p_only: only });
  expect(r.status).toBe(200);
  return r.json;
};

type RequestRow = { id: string; kind: string; enquiry_ref: string; status: string; outcome: string | null; details_enc: string | null; actions_taken: string[] };
const requests = async (): Promise<RequestRow[]> => (await rpc<RequestRow[]>(dpo, "list_privacy_requests", { p_limit: 500 })).json;
const requestOf = async (e: Enquiry): Promise<RequestRow> => {
  const row = (await requests()).find((r) => r.enquiry_ref === e.enquiryRef && r.kind === "erasure");
  if (!row) throw new Error("no erasure request for this profile");
  return row;
};
// What the sign-in service says of a person's user: 200 while it is there, 404 once it is gone.
const signIn = async (e: Enquiry): Promise<number> => (await fetch(`${apiUrl}/auth/v1/admin/users/${e.userId}`, { headers: { apikey: anonKey, Authorization: `Bearer ${serviceKey}` } })).status;
const isThere = async (e: Enquiry): Promise<boolean> => (await rpc(dir, "get_lead", { p_id: e.leadId })).json !== null;

// An erasure the way the product does it: the DPO raises it for an identified person, submits it, the director approves it.
async function erase(e: Enquiry): Promise<void> {
  const made = await svc<{ created: boolean; request_id: string }>("svc_create_privacy_request", { p_actor: DPO, p_lead_id: e.leadId, p_kind: "erasure", p_details_enc: "\\xc0ffee" });
  expect(made.json.created).toBe(true);
  expect((await rpc<{ submitted: boolean }>(dpo, "submit_erasure", { p_request_id: made.json.request_id })).json.submitted).toBe(true);
  expect((await rpc<{ decided: boolean }>(dir, "decide_erasure", { p_request_id: made.json.request_id, p_approve: true })).json.decided).toBe(true);
}

let before: number | null = null;
let ERASED: Enquiry, HELD: Enquiry, AGED: Enquiry, CONTROL: Enquiry;
let only: string[];

beforeAll(async () => {
  const policies = await rpc<{ policies: { rule_key: string; period_days: number | null }[] }>(dpo, "list_retention_policies");
  before = policies.json.policies.find((p) => p.rule_key === "non_converted_lead")?.period_days ?? null;
  // The first nights run with the period blank, which is how a college starts; afterAll puts back whatever was there.
  expect((await rpc<{ saved: boolean }>(dpo, "set_retention_period", { p_rule_key: "non_converted_lead", p_period_days: null })).json.saved).toBe(true);
  ERASED = await createEnquiry({ firstName: "PurgeErased" });
  HELD = await createEnquiry({ firstName: "PurgeHeld" });
  AGED = await createEnquiry({ firstName: "PurgeAged" });
  CONTROL = await createEnquiry({ firstName: "PurgeControl" });
  await erase(ERASED);
  await erase(HELD);
  expect((await rpc<{ held?: boolean }>(dpo, "set_legal_hold", { p_lead_id: HELD.leadId, p_hold: true })).status).toBe(200);
  // The fixture's closed stage asks for a reason.
  for (const e of [AGED, CONTROL]) expect((await rpc<{ changed?: number }>(dir, "change_stage", { p_lead_ids: [e.leadId], p_stage: "lost", p_sub_reason: "fees" })).json.changed).toBe(1);
  only = [ERASED.leadId, HELD.leadId, AGED.leadId];
});

afterAll(async () => {
  await rpc(dpo, "set_retention_period", { p_rule_key: "non_converted_lead", p_period_days: before });
});

describe("the nightly purge on a fake clock", () => {
  it("leaves a restricted profile alone before its year is up, and a blank retention period deletes nothing", async () => {
    expect(await isThere(AGED)).toBe(true);
    const night = await purge(300, only);
    expect(night).toMatchObject({ queued_notices: 0, deleted_by_erasure: 0, deleted_by_retention: 0 });
    expect((await requestOf(ERASED)).status).toBe("approved");
    const farOff = await purge(5000, [AGED.leadId]);
    expect(farOff).toMatchObject({ queued_notices: 0, deleted_by_retention: 0 });
    expect(await isThere(AGED)).toBe(true);
  });

  it("deletes the restricted profile at the floor, skips the one under a legal hold, and writes audit rows", async () => {
    expect(await signIn(ERASED)).toBe(200);
    const night = await purge(366, only);
    expect(night.deleted_by_erasure).toBe(1);
    expect(night.skipped_for_hold).toBe(1);
    const erased = await requestOf(ERASED);
    expect(erased).toMatchObject({ status: "completed", outcome: "erased", details_enc: null });
    expect(erased.actions_taken).toContain("hard_deleted");
    expect((await requestOf(HELD)).status).toBe("approved");
    // The sign-in record goes with the erased person, and the held one keeps theirs.
    expect(await signIn(ERASED)).toBe(404);
    expect(await signIn(HELD)).toBe(200);
    const deletes = await auditRows("delete");
    const mine = deletes.filter((r) => r.table_name === "leads" && r.row_id === ERASED.leadId);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.actor_label).toBe("system:privacy_purge");
    expect(deletes.some((r) => r.detail.kind === "purge" && Number(r.detail.deleted_by_erasure) >= 1)).toBe(true);
    expect(JSON.stringify(deletes.filter((r) => r.row_id === ERASED.leadId))).not.toContain("PurgeErased");
  });

  it("keeps skipping the held profile on every later night, however old it is", async () => {
    const night = await purge(5000, [HELD.leadId]);
    expect(night.deleted_by_erasure).toBe(0);
    expect(night.skipped_for_hold).toBe(1);
    expect((await requestOf(HELD)).status).toBe("approved");
  });

  it("queues the 48 hour notice for an aged lead, deletes it no sooner than 48 hours after the notice went out, and not before", async () => {
    expect((await rpc<{ saved: boolean }>(dpo, "set_retention_period", { p_rule_key: "non_converted_lead", p_period_days: 730 })).json.saved).toBe(true);
    const first = await purge(731, only);
    expect(first.queued_notices).toBe(1);
    expect(first.deleted_by_retention).toBe(0);
    expect(await isThere(AGED)).toBe(true);
    const pending = await svc<{ notice_id: string; enquiry_ref: string; erase_on: string }[]>("svc_pending_privacy_notices", { p_limit: 1000 });
    const notice = pending.json.find((n) => n.enquiry_ref === AGED.enquiryRef);
    expect(notice, "the notice is waiting for the sender").toBeDefined();
    const sent = await svc<boolean>("svc_privacy_notice_done", { p_notice_id: notice?.notice_id, p_delivered: true, p_at: at(731) });
    expect(sent.json).toBe(true);
    expect((await purge(732, only)).deleted_by_retention).toBe(0);
    expect(await isThere(AGED)).toBe(true);
    const third = await purge(733.1, only);
    expect(third.deleted_by_retention).toBe(1);
    expect(await isThere(AGED)).toBe(false);
    const audit = await auditRows("delete");
    expect(audit.filter((r) => r.table_name === "leads" && r.row_id === AGED.leadId)).toHaveLength(1);
  });

  it("never touches a profile outside the list it was given", async () => {
    expect(await isThere(CONTROL)).toBe(true);
  });
});
