import { describe, expect, it } from "vitest";
import { Turning18Job, type PendingNotice } from "@newage/core/parent";
import { maskEmail } from "@newage/core/crypto";
import { claims, digilocker, myProfiles, parentWriter, sealClaimContact, startChild, turning } from "./support/flows";
import { addDays, eighteenthBirthday, minorDob, newUser } from "./support/stack";

// Roadmap R1-M7, turning 18, end to end through PostgREST and the product's own services, with a fake clock:
//   notices are queued; a one-time code alone does not move ownership; a DigiLocker match does, in one transaction; without a
//   match the claim goes to staff and nothing moves; the parent's link becomes a view-only adult-linked one; the parent's
//   consents are marked superseded; marketing stays paused in the window (that rule is the SQL predicate app.outreach_allowed,
//   proven in turning18.test.sql and frozen_profile.test.sql: it is not reachable from the API on purpose).
// It runs in the postgrest-flows CI job, against a fresh local stack with the probe fixture. It makes its own people. The last test
// needs handover_notices_ref recorded in that stack, which the job does after loading the fixture: nothing is delivered without it.
describe("turning 18 through PostgREST", () => {
  it("the path is open here because the fixture holds a sign-off reference", async () => {
    expect(await parentWriter.pathState()).toMatchObject({ open: true });
  });

  it("queues the notices, holds ownership until a match, and moves it in one go on a match", async () => {
    const dob = minorDob();
    const birthday = eighteenthBirthday(dob);
    const { parent, leadId, ref, first } = await startChild({ dob });
    const job = new Turning18Job({ writer: turning });

    // The day before the 18th birthday nothing opens for this child.
    const before = await job.run(addDays(birthday, -1));
    expect(before.casesOpened).toBe(0);
    expect((await turning.pending(500)).filter((n) => n.leadId === leadId)).toEqual([]);

    // On the day: a case opens and the first notice to the parent waits. No notifier is set up, so it stays queued.
    const day = await job.run(birthday);
    expect(day.casesOpened).toBeGreaterThanOrEqual(1);
    const queued = (await turning.pending(500)).filter((n) => n.leadId === leadId);
    expect(queued.map((n) => [n.audience, n.kind])).toEqual([["parent", "first"]]);
    expect((await job.run(birthday)).casesOpened).toBe(0);

    // The parent's own view says so.
    const mine = await myProfiles(parent.id);
    expect(mine.profiles[0]).toMatchObject({ lead_id: leadId, role: "owner", relation: "parent", turning18: { status: "open" } });

    // The student proves their OWN contact by a code (the sign-in service did that) and names the profile. Nothing moves.
    const student = await newUser("student");
    expect(await turning.claimStart(student.id, ref, dob, "s***@f***.test")).toMatchObject({ status: "started", leadId });
    await sealClaimContact(student.id, leadId, student.email);
    expect((await myProfiles(parent.id)).profiles[0]).toMatchObject({ lead_id: leadId, role: "owner" });
    expect((await myProfiles(student.id)).profiles).toEqual([]);

    // A date of birth that is wrong for the profile, or a stranger's name, moves nothing either.
    digilocker.addPerson("wrong-name", { tokenRef: "dl-1", name: "Someone Else", dob });
    expect(await claims.verifyWithDigiLocker(student.id, "wrong-name")).toEqual({ ok: false, reason: "no_match" });
    digilocker.addPerson("wrong-dob", { tokenRef: "dl-2", name: `${first} Rao`, dob: addDays(dob, 1) });
    expect(await claims.verifyWithDigiLocker(student.id, "wrong-dob")).toEqual({ ok: false, reason: "no_match" });
    expect((await myProfiles(parent.id)).profiles[0]).toMatchObject({ lead_id: leadId, role: "owner" });
    expect((await myProfiles(student.id)).profiles).toEqual([]);

    // A match moves it, in one transaction.
    digilocker.addPerson("match", { tokenRef: "dl-3", name: `${first} Kumari Rao`, dob });
    expect(await claims.verifyWithDigiLocker(student.id, "match")).toEqual({ ok: true });
    const studentView = await myProfiles(student.id);
    expect(studentView.profiles).toHaveLength(1);
    expect(studentView.profiles[0]).toMatchObject({ lead_id: leadId, role: "owner", relation: "self" });
    // The profile's contact is now the student's own, not the number the parent gave: the student sees their own address.
    expect(studentView.profiles[0]?.contact_masked).toBe(maskEmail(student.email));
    // The parent keeps a view-only link; it is no longer the owner and cannot see the profile's details.
    const parentView = await myProfiles(parent.id);
    expect(parentView.profiles).toHaveLength(1);
    expect(parentView.profiles[0]).toMatchObject({ lead_id: leadId, role: "adult_linked" });
    expect(parentView.profiles[0]).not.toHaveProperty("consents");
    // Their old consent is no longer the one in force: it is marked superseded, and is still there as evidence.
    const consents = studentView.profiles[0]?.consents ?? [];
    expect(consents.find((c) => c.purpose === "counselling_contact")?.state).toBe("superseded");
    // The case is done: the daily job has nothing more to say about it.
    expect((await turning.pending(500)).filter((n) => n.leadId === leadId).every((n) => n.kind === "first" || n.kind === "claimed")).toBe(true);
  });

  it("without a match the claim goes to staff and nothing moves", async () => {
    const dob = minorDob();
    const { parent, leadId, ref } = await startChild({ dob });
    await new Turning18Job({ writer: turning }).run(eighteenthBirthday(dob));
    const student = await newUser("student");
    expect(await turning.claimStart(student.id, ref, dob, "s***@f***.test")).toMatchObject({ status: "started", leadId });
    // The claim step seals the student's own contact right after the code; until it has, there is nothing to hand over and no way out is open.
    expect(await claims.requestStaffCheck(student.id)).toBe("not_started");
    await sealClaimContact(student.id, leadId, student.email);
    const asked = await claims.requestStaffCheck(student.id);
    expect(asked, `the claim row after asking: ${JSON.stringify((await myProfiles(student.id)).claim)}`).toBe("requested");
    expect((await myProfiles(student.id)).claim).toMatchObject({ status: "recovery", recovery_requested: true });
    expect((await myProfiles(parent.id)).profiles[0]).toMatchObject({ lead_id: leadId, role: "owner" });
    expect((await myProfiles(student.id)).profiles).toEqual([]);
  });

  it("a wrong reference or date of birth is refused and counted, five an hour", async () => {
    const dob = minorDob();
    const { ref } = await startChild({ dob });
    const stranger = await newUser("stranger");
    for (let i = 0; i < 5; i += 1) expect(await turning.claimStart(stranger.id, ref, addDays(dob, 3), "x")).toEqual({ status: "not_found" });
    expect(await turning.claimStart(stranger.id, ref, dob, "x")).toEqual({ status: "rate_limited" });
  });

  it("reminds every seven days once the 30 days have passed, and sends a notice only after the notifier took it", async () => {
    const dob = minorDob();
    const birthday = eighteenthBirthday(dob);
    const { leadId } = await startChild({ dob });
    const taken: PendingNotice[] = [];
    const job = new Turning18Job({ writer: turning, notifier: { send: async (n) => void taken.push(n) } });
    await job.run(birthday);
    expect(taken.filter((n) => n.leadId === leadId).map((n) => n.kind)).toEqual(["first"]);
    const quiet = await job.run(addDays(birthday, 30));
    expect(quiet.reminders).toBe(0);
    const first = await job.run(addDays(birthday, 37));
    expect(first.reminders).toBeGreaterThanOrEqual(1);
    expect(taken.filter((n) => n.leadId === leadId).map((n) => n.kind)).toEqual(["first", "reminder"]);
    expect((await job.run(addDays(birthday, 37))).reminders).toBe(0);
    expect((await job.run(addDays(birthday, 44))).reminders).toBeGreaterThanOrEqual(1);
  });
});
