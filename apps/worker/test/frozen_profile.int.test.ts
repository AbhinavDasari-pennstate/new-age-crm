import { describe, expect, it } from "vitest";
import { ID } from "@newage/core/rbac";
import { FakeContactProtector } from "@newage/core/enquiry-fakes";
import { PostgrestEnquiryWriter } from "@newage/core/enquiry";
import { cfg, myProfiles, startChild, turning } from "./support/flows";
import { addDays, call, minorDob, newUser, serviceToken, userToken } from "./support/stack";
import { isoToday } from "@newage/core/enquiry-client";

// Roadmap R1-M7, the frozen profile, through PostgREST: a verified date of birth under 18 on a profile no parent owns hides it
// from every staff list (queues and the rest read through the same lead scope; campaigns and agent tools read nothing a staff
// list cannot, and the SQL predicate app.outreach_allowed is proven in frozen_profile.test.sql), and the profile is erased on
// the fifteenth day without a parent. A parent-owned profile with the same finding is not frozen.
// It runs in the postgrest-flows CI job, against a fresh local stack with the probe fixture.
const today = isoToday();
const director = userToken(ID.staff.DIR, "aal2");
const teamLead = userToken(ID.staff.TL_A, "aal2");
const counsellor = userToken(ID.staff.CNS_A, "aal2");
async function visibleTo(token: string, leadId: string): Promise<boolean> {
  const r = await call(token, "list_leads", { p_limit: 500 });
  expect(r.status).toBe(200);
  return (r.json as { id: string }[]).some((l) => l.id === leadId);
}

async function adultEnquiry(): Promise<{ userId: string; leadId: string }> {
  const user = await newUser("adult");
  // The newest notice: form-schema.int.test.ts publishes one on the same stack.
  const notice = (await call(serviceToken(), "public_notice", { p_lang: "en" })).json as { id: string };
  const leadId = crypto.randomUUID();
  const protector = new FakeContactProtector();
  const out = await new PostgrestEnquiryWriter(cfg).createAdultEnquiry({
    userId: user.id, leadId, contact: await protector.protect(leadId, { email: user.email }),
    draft: { firstName: "Ravi", lastName: "Kumar", state: "Telangana", programmeId: null, dob: "1990-01-01", channel: "email", contact: user.email, purposes: ["counselling_contact"], noticeId: notice.id, source: "web_enquiry" },
  });
  if (out.status !== "created") throw new Error(`the adult enquiry was not created: ${out.status}`);
  return { userId: user.id, leadId };
}

describe("a verified date of birth under 18 with no parent", () => {
  it("hides the profile from staff, keeps it from the queues, and erases it on day 15", async () => {
    const { userId, leadId } = await adultEnquiry();
    // Before: the director sees it (it has no team or owner yet, which the director's scope covers).
    expect(await visibleTo(director, leadId)).toBe(true);
    expect(await turning.recordVerifiedDob(leadId, minorDob(), today)).toBe("frozen");
    // After: nobody on staff sees it, whatever their scope.
    expect(await visibleTo(director, leadId)).toBe(false);
    expect(await visibleTo(teamLead, leadId)).toBe(false);
    expect(await visibleTo(counsellor, leadId)).toBe(false);
    // The person who made it is told, and when it will go.
    const mine = await call(userToken(userId), "my_enquiry");
    expect(mine.status).toBe(200);
    expect(JSON.stringify(mine.json)).toContain(addDays(today, 15));
    // Day 14: still there. Day 15: erased, once.
    expect(await turning.eraseFrozen(addDays(today, 14))).toBe(0);
    expect(await turning.eraseFrozen(addDays(today, 15))).toBe(1);
    expect(await turning.eraseFrozen(addDays(today, 15))).toBe(0);
    expect(await visibleTo(director, leadId)).toBe(false);
  });

  it("is not done to a profile a parent owns: the finding is recorded and the profile stays", async () => {
    const dob = minorDob();
    const { leadId, parent } = await startChild({ dob });
    expect(await turning.recordVerifiedDob(leadId, dob, today)).toBe("recorded");
    expect(await visibleTo(director, leadId)).toBe(true);
    expect((await myProfiles(parent.id)).profiles[0]).toMatchObject({ lead_id: leadId, role: "owner", frozen: null });
  });

  it("refuses a date that cannot be one", async () => {
    const { leadId } = await adultEnquiry();
    await expect(turning.recordVerifiedDob(leadId, addDays(today, 5), today)).rejects.toMatchObject({ status: 400 });
  });
});
