import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { ID } from "@newage/core/rbac";
import { isoToday } from "@newage/core/enquiry-client";
import { addDays, call, serviceToken, userToken } from "./support/stack";

// R1-M15 acceptance: the four pilot targets compute correctly on a fixture whose answers are known, read through PostgREST as each role would.
// The database's own history (adoption over past days, the worst moment of the unassigned share, the median of the first response with the enquiries
// still waiting counted at their wait so far) is proven on dated rows in supabase/tests/database/pilot_metrics.test.sql; a running stack cannot backdate
// anything, so this test creates the fixture live and checks the DIFFERENCE it makes (six more enquiries, none owned, then all owned, two of them
// called), and the role and baseline rules on the wire. Everything made here is made today, and the report's fortnight ends yesterday: so the report's
// first response counts must NOT move, while the Overview (which counts today) must. The Overview and the report read a snapshot that the worker
// refreshes every 15 minutes; no worker runs here, so the test refreshes it itself (the service role's api.svc_refresh_overview) after it writes.
// It writes leads and the college's baseline, and reads whole-college counts, so it runs on its own, one file at a time, after the others
// (vitest.int-pilot.config.ts, `pnpm test:int:pilot`): a test writing leads beside it would move the very counts it compares.
// Not run on the author's machine (no local stack there); the postgrest-probe CI job is what runs it.
const director = userToken(ID.staff.DIR, "aal2");
const leader = userToken(ID.staff.LDR, "aal2");
const admin = userToken(ID.staff.ADM, "aal2");
const adminNoSecondFactor = userToken(ID.staff.ADM, "aal1");
const counsellorA = userToken(ID.staff.CNS_A, "aal2");
const service = serviceToken();

type Report = {
  granted: boolean; code?: string; can_set_baseline?: boolean;
  unassigned: { now_total: number; now_unassigned: number; status: string };
  first_response: { answered: number; not_answered: number; median_minutes: number | null; target_minutes: number | null; status: string; baseline: { minutes: number; from: string; to: string } | null };
  adoption: { status: string; days: unknown[]; target_pct: number };
  window: { from: string; to: string };
  access: { denied_total: number; privileged_total: number } | null;
};
const report = async (token: string): Promise<Report> => {
  const r = await call(token, "pilot_metrics", { p_days: 14 });
  expect(r.status).toBe(200);
  return r.json as Report;
};

type Overview = { granted: boolean; current: { leads: number; contacted: number } };
const overview = async (token: string): Promise<Overview> => {
  const r = await call(token, "overview", {});
  expect(r.status).toBe(200);
  return r.json as Overview;
};
const refresh = async (): Promise<void> => {
  const r = await call(service, "svc_refresh_overview", {});
  expect(r.status).toBe(200);
};

const RUN = randomBytes(4).toString("hex");
const SOURCE = `int-pilot-${RUN}`;
const COUNT = 6;
const ANSWERED = 2;
const enquiry = (i: number): Record<string, unknown> => ({
  p_id: randomUUID(), p_first_name: `Pilot${i}`, p_last_name: RUN, p_dob: "2000-01-01",
  p_phone_enc: `\\x${randomBytes(24).toString("hex")}`, p_phone_bidx: `pilot-${RUN}-${i}`, p_phone_masked: `98xxxxxx${String(i).padStart(2, "0")}`,
  p_email_enc: null, p_email_bidx: null, p_email_masked: null,
  p_state: "Kerala", p_city: "Kochi", p_programme_ids: [ID.p1], p_source: SOURCE, p_assign_now: false,
});

afterAll(async () => {
  // The baseline belongs to the whole college: leave none behind for the next test.
  await call(admin, "set_pilot_baseline", { p_minutes: null, p_from: null, p_to: null, p_note: null });
});

describe("the pilot report on a live stack", () => {
  it("counts six new unowned enquiries, then none unowned once assigned; two calls show in the Overview and not in a fortnight that ended yesterday", async () => {
    await refresh();
    const before = await report(director);
    expect(before.granted).toBe(true);
    const seen = await overview(director);
    expect(seen.granted).toBe(true);

    const ids: string[] = [];
    for (let i = 0; i < COUNT; i += 1) {
      const body = enquiry(i);
      const made = await call(director, "create_lead", body);
      expect(made.status).toBe(200);
      expect(made.json).toMatchObject({ created: true });
      ids.push(body.p_id as string);
    }
    const waiting = await report(director);
    expect(waiting.unassigned.now_total - before.unassigned.now_total).toBe(COUNT);
    expect(waiting.unassigned.now_unassigned - before.unassigned.now_unassigned).toBe(COUNT);
    // Made today, so outside the fortnight that ends yesterday: neither first response count moves.
    expect(waiting.first_response.answered).toBe(before.first_response.answered);
    expect(waiting.first_response.not_answered).toBe(before.first_response.not_answered);

    // The job gives every one an owner: the unassigned count falls back, the total stays.
    expect((await call(service, "svc_run_assignment", { p_limit: 100, p_lead_ids: ids })).json).toBe(COUNT);
    const assigned = await report(director);
    expect(assigned.unassigned.now_total - before.unassigned.now_total).toBe(COUNT);
    expect(assigned.unassigned.now_unassigned).toBe(before.unassigned.now_unassigned);

    // Their owners (programme 1 goes to team A's counsellors) call two of them: a real call, by a person, counts; nothing else does.
    const owned = await call(director, "search_leads", { p_filters: { source: SOURCE }, p_limit: 50, p_offset: 0, p_sort: "recent", p_total: false });
    const rows = owned.json as { id: string; owner_id: string }[];
    expect(rows).toHaveLength(COUNT);
    for (const row of rows.slice(0, ANSWERED)) {
      const logged = await call(userToken(row.owner_id, "aal2"), "log_interaction", { p_lead_id: row.id, p_kind: "call", p_direction: "outbound", p_outcome: "connected", p_duration_seconds: 60, p_body_enc: null });
      expect(logged.json).toMatchObject({ logged: true });
    }
    // The first call reaches the figures with the snapshot (a refresh every 15 minutes in production, here at once): the Overview's Contacted moves by two.
    await refresh();
    const after = await overview(director);
    expect(after.current.leads - seen.current.leads).toBe(COUNT);
    expect(after.current.contacted - seen.current.contacted).toBe(ANSWERED);
    // The report's fortnight still ends yesterday, so these calls on today's enquiries leave its counts and the window where they were.
    const answered = await report(director);
    expect(answered.first_response.answered).toBe(before.first_response.answered);
    expect(answered.first_response.not_answered).toBe(before.first_response.not_answered);
    const indiaToday = isoToday(new Date(Date.now() + 330 * 60_000));
    expect(answered.window.to).toBe(addDays(indiaToday, -1));
  }, 120_000);

  it("shows 'no baseline yet' until the administrator records one, then halves it into a target that is never 'met' on nothing", async () => {
    await call(admin, "set_pilot_baseline", { p_minutes: null, p_from: null, p_to: null, p_note: null });
    const none = await report(director);
    expect(none.first_response.baseline).toBeNull();
    expect(none.first_response.status).toBe("no_baseline");
    expect(none.first_response.target_minutes).toBeNull();

    const to = addDays(isoToday(), -4);
    const from = addDays(to, -13);
    const saved = await call(admin, "set_pilot_baseline", { p_minutes: 600, p_from: from, p_to: to, p_note: "front desk register" });
    expect(saved.json).toMatchObject({ saved: true });
    await refresh();
    const set = await report(director);
    expect(set.first_response.baseline).toMatchObject({ minutes: 600, from, to });
    expect(set.first_response.target_minutes).toBe(300);
    // Every enquiry on this stack was made today, which is outside the fortnight, so there is nothing to judge: "no data", never "met". (On a stack that
    // has run across midnight, the enquiries of yesterday count, each at the time it took or its wait so far: the status then follows the median.)
    const median = set.first_response.median_minutes;
    expect(set.first_response.status).toBe(median === null ? "no_data" : median <= 300 ? "met" : "not_met");
  });

  it("records a baseline only for the administrator at the second factor, over a real two weeks that is not in the future", async () => {
    const to = addDays(isoToday(), -4);
    const from = addDays(to, -13);
    const body = { p_minutes: 60, p_from: from, p_to: to, p_note: null };
    expect((await call(director, "set_pilot_baseline", body)).json).toMatchObject({ saved: false, code: "not_permitted" });
    expect((await call(counsellorA, "set_pilot_baseline", body)).json).toMatchObject({ saved: false, code: "not_permitted" });
    expect((await call(adminNoSecondFactor, "set_pilot_baseline", body)).json).toMatchObject({ saved: false });
    expect((await call(admin, "set_pilot_baseline", { ...body, p_from: addDays(to, -12) })).json).toMatchObject({ saved: false, code: "short_window" });
    expect((await call(admin, "set_pilot_baseline", { ...body, p_from: addDays(isoToday(), -1), p_to: addDays(isoToday(), 20) })).json).toMatchObject({ saved: false, code: "future" });
    expect((await call(admin, "set_pilot_baseline", { ...body, p_minutes: 0 })).json).toMatchObject({ saved: false, code: "bad_minutes" });
  });

  it("gives the report to the wide roles, the access review only to those who may read the audit log, and nothing to a counsellor", async () => {
    const dir = await report(director);
    expect(dir.granted).toBe(true);
    expect(dir.access).not.toBeNull();
    expect(dir.can_set_baseline).toBe(false);
    expect((await report(admin)).can_set_baseline).toBe(true);
    const ldr = await report(leader);
    expect(ldr.granted).toBe(true);
    expect(ldr.access).toBeNull();
    // The report counts every counsellor and every lead: a counsellor's own scope is the Overview, not this.
    expect((await report(counsellorA)).granted).toBe(false);
    const aal1 = await call(userToken(ID.staff.DIR, "aal1"), "pilot_metrics", { p_days: 14 });
    expect(aal1.json).toMatchObject({ granted: false, code: "mfa_required" });
    // The refused calls above are what the access review counts: the DIR sees at least those on the next read.
    const after = await report(director);
    expect((after.access as { denied_total: number }).denied_total).toBeGreaterThanOrEqual((dir.access as { denied_total: number }).denied_total + 2);
  });
});
