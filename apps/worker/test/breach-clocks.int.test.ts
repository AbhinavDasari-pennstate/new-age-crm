import { toPgBytea } from "@newage/core/leads";
import { describe, expect, it } from "vitest";
import { auditRows, createEnquiry, crypto, DIR, DPO, holderToken, rpc, staffToken, svc } from "./privacy-support";

// R1-M13 acceptance (b): from the moment a breach was noticed the five deadlines compute (the college 2 hours by default, CERT-In 6 hours, the Board's first
// intimation and the people affected "without delay" with no number, the Board's report 72 hours); the bulk notice carries the five items, once, to the people
// selected; and the incident pack exports and is written to the audit log. The database rules are proven in supabase/tests/database/breach_register.test.sql and
// breach_notice.test.sql; this walks them over HTTP, as the DPO, the director and a person.
type Clock = { to: string; rule: string; due_at: string | null; sent_at: string | null; state: string; minutes_to_send: number | null };
type Detail = { granted: boolean; code?: string; breach: { id: string; reference: string; clocks: Clock[]; has_notice: boolean }; notifications: { to: string }[]; affected: { selected: number; notified: number } };
const MIN = 60_000;
const dpo = () => staffToken(DPO);
const iso = (ms: number): string => new Date(ms).toISOString();
const clockOf = (d: Detail, to: string): Clock => d.breach.clocks.find((c) => c.to === to) as Clock;

const ITEMS = { en: { what_happened: "A mailbox with enquiry details was exposed.", consequences: "Your name and phone may have been seen.", what_we_did: "We closed the mailbox.", what_to_do: "Be careful with unknown callers.", contact: "dpo@college.example" } };

async function open(noticedMs: number): Promise<string> {
  const r = await rpc<{ opened: boolean; id: string; code?: string }>(dpo(), "open_breach", {
    p_noticed_at: iso(noticedMs), p_nature: "Int test: a mailbox was exposed.", p_data_classes: ["contact", "names_and_ids"], p_affected: 3, p_minors: 0, p_containment: null, p_drill: true,
  });
  expect(r.json.opened, JSON.stringify(r.json)).toBe(true);
  return r.json.id;
}
const get = async (id: string, nowMs?: number): Promise<Detail> => (await rpc<Detail>(dpo(), "get_breach", { p_id: id, p_now: nowMs ? iso(nowMs) : null })).json;

describe("the five clocks", () => {
  it("run from noticed_at: 2 hours, 6 hours, without delay twice, 72 hours", async () => {
    const noticed = Date.now() - 10 * 86_400_000;
    const id = await open(noticed);
    const d = await get(id, noticed + 90 * MIN);
    expect(d.breach.clocks.map((c) => c.to)).toEqual(["college", "cert_in", "board_initial", "board_report", "principals"]);
    const hours = (c: Clock) => (Date.parse(c.due_at as string) - noticed) / (60 * MIN);
    expect(hours(clockOf(d, "college"))).toBe(2);
    expect(hours(clockOf(d, "cert_in"))).toBe(6);
    expect(hours(clockOf(d, "board_report"))).toBe(72);
    expect(clockOf(d, "board_initial").due_at).toBeNull();
    expect(clockOf(d, "principals").due_at).toBeNull();
    // Ninety minutes in: the college and CERT-In are still open, the two without a number say so.
    expect(clockOf(d, "college").state).toBe("open");
    expect(clockOf(d, "cert_in").state).toBe("open");
    expect(clockOf(d, "board_initial").state).toBe("open_no_deadline");
    // Seven hours in, nothing sent: the college and CERT-In are overdue, the Board's report is not.
    const late = await get(id, noticed + 7 * 60 * MIN);
    expect(clockOf(late, "college").state).toBe("overdue");
    expect(clockOf(late, "cert_in").state).toBe("overdue");
    expect(clockOf(late, "board_report").state).toBe("open");
  });

  it("stop when the notice is recorded, on time or late", async () => {
    const noticed = Date.now() - 10 * 86_400_000;
    const id = await open(noticed);
    const record = async (to: string, afterMin: number, via: string) => {
      const r = await rpc<{ recorded: boolean; code?: string }>(dpo(), "record_breach_notification", { p_id: id, p_recipient: to, p_sent_at: iso(noticed + afterMin * MIN), p_via: via, p_note: null });
      expect(r.json.recorded, `${to}: ${JSON.stringify(r.json)}`).toBe(true);
    };
    await record("college", 60, "phone");
    await record("cert_in", 7 * 60, "filing");
    await record("board_initial", 30 * 60, "filing");
    await record("board_report", 71 * 60, "filing");
    const d = await get(id);
    expect(clockOf(d, "college")).toMatchObject({ state: "sent_on_time", minutes_to_send: 60 });
    expect(clockOf(d, "cert_in")).toMatchObject({ state: "sent_late", minutes_to_send: 420 });
    expect(clockOf(d, "board_initial")).toMatchObject({ state: "sent", minutes_to_send: 1800 });
    expect(clockOf(d, "board_report")).toMatchObject({ state: "sent_on_time", minutes_to_send: 4260 });
    expect(clockOf(d, "principals").state).toBe("open_no_deadline");
    expect(d.notifications.map((n) => n.to).sort()).toEqual(["board_initial", "board_report", "cert_in", "college"]);
  });

  it("are the DPO's alone: the director is refused, and the refusal is in the audit log", async () => {
    const id = await open(Date.now() - MIN);
    const refused = await rpc<{ granted: boolean; code: string }>(staffToken(DIR), "get_breach", { p_id: id, p_now: null });
    expect(refused.json).toMatchObject({ granted: false, code: "not_permitted" });
    const denied = await auditRows("access_denied");
    expect(denied.some((r) => r.row_id === id && r.detail.kind === "breach_get")).toBe(true);
  });
});

describe("the bulk notice", () => {
  it("carries the five items to the people selected, once, on their own page; freezes the items; and the pack is an audit row", async () => {
    const { env } = await crypto();
    const person = await createEnquiry({ firstName: "BreachInt", purposes: ["counselling_contact"] });
    const id = await open(Date.now() - 20 * MIN);

    const noNotice = await rpc<{ queued: boolean; code?: string }>(dpo(), "queue_breach_notices", { p_id: id, p_items: [] });
    expect(noNotice.json).toMatchObject({ queued: false, code: "no_notice" });

    expect((await rpc<{ saved: boolean }>(dpo(), "set_breach_notice", { p_id: id, p_items: ITEMS })).json.saved).toBe(true);
    // This incident is a drill, and a drill's notice goes for real: it takes a list, never every live profile.
    const every = await rpc<{ added: boolean; code?: string }>(dpo(), "add_breach_affected", { p_id: id, p_refs: [], p_all: true });
    expect(every.json).toMatchObject({ added: false, code: "drill_list_only" });
    const added = await rpc<{ added: boolean; new: number }>(dpo(), "add_breach_affected", { p_id: id, p_refs: [person.enquiryRef], p_all: false });
    expect(added.json).toMatchObject({ added: true, new: 1 });

    const rec = await rpc<{ granted: boolean; recipients: { lead_id: string; language: string }[] }>(dpo(), "breach_recipients", { p_id: id, p_limit: 500 });
    expect(rec.json.recipients.map((r) => r.lead_id)).toEqual([person.leadId]);
    const values = Object.values(ITEMS.en);
    const vars_enc = toPgBytea(await env.encrypt(JSON.stringify(values), { field: "message_vars", subjectId: person.leadId }));
    const sent = await rpc<{ queued: boolean; told: number; portal_only: number; already: number }>(dpo(), "queue_breach_notices", { p_id: id, p_items: [{ lead_id: person.leadId, language: "en", vars_enc }] });
    expect(sent.json).toMatchObject({ queued: true, told: 1 });
    // A phone-only profile with the SMS text not yet registered with DLT is told on its banner alone.
    expect(sent.json.portal_only).toBe(1);

    // The person's own page carries exactly the five items, as they were when it was sent.
    const mine = await rpc<{ breach_id: string; items: Record<string, string> }[]>(holderToken(person.userId), "my_breach_notices", {});
    expect(mine.json).toHaveLength(1);
    expect(mine.json[0]?.breach_id).toBe(id);
    expect(mine.json[0]?.items).toEqual(ITEMS.en);

    // A second send tells nobody again, the items are frozen, and the register says the people affected were told.
    const again = await rpc<{ told: number; already: number }>(dpo(), "queue_breach_notices", { p_id: id, p_items: [{ lead_id: person.leadId, language: "en", vars_enc }] });
    expect(again.json).toMatchObject({ told: 0, already: 1 });
    const edit = await rpc<{ saved: boolean; code: string }>(dpo(), "set_breach_notice", { p_id: id, p_items: { en: { ...ITEMS.en, contact: "other@college.example" } } });
    expect(edit.json).toMatchObject({ saved: false, code: "already_sent" });
    const d = await get(id);
    expect(clockOf(d, "principals").state).toBe("sent");
    expect(d.affected).toMatchObject({ selected: 1, notified: 1 });

    // The incident pack exports, names no one, and every export is one audit row.
    const before = (await auditRows("privileged_read")).filter((r) => r.detail.kind === "breach_pack" && r.row_id === id).length;
    const pack = await rpc<Detail & { generated_at: string }>(dpo(), "breach_pack", { p_id: id, p_now: null });
    expect(pack.json.granted).toBe(true);
    expect(JSON.stringify(pack.json)).not.toContain(person.enquiryRef);
    expect(JSON.stringify(pack.json)).not.toContain(person.phone);
    const after = (await auditRows("privileged_read")).filter((r) => r.detail.kind === "breach_pack" && r.row_id === id);
    expect(after.length).toBe(before + 1);
    expect(JSON.stringify(after[0])).not.toContain("BreachInt");

    // The templates a new college needs are seeded by one call of the service role.
    const seeded = await svc<number>("svc_seed_breach_templates", {});
    expect(seeded.status).toBe(200);
  });
});
