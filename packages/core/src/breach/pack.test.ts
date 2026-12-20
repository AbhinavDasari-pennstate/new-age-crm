import { describe, expect, it } from "vitest";
import type { Clock } from "./clocks";
import { renderPack, type PackInput } from "./pack";

const clocks: Clock[] = [
  { to: "college", rule: "contract", due_at: "2030-03-13T02:30:00Z", sent_at: "2030-03-13T02:00:00Z", state: "sent_on_time", minutes_to_send: 90, elapsed_minutes: 90 },
  { to: "cert_in", rule: "cert_in_6h", due_at: "2030-03-13T06:30:00Z", sent_at: null, state: "overdue", minutes_to_send: null, elapsed_minutes: 500 },
  { to: "board_initial", rule: "without_delay", due_at: null, sent_at: null, state: "open_no_deadline", minutes_to_send: null, elapsed_minutes: 500 },
  { to: "board_report", rule: "board_72h", due_at: "2030-03-16T00:30:00Z", sent_at: null, state: "open", minutes_to_send: null, elapsed_minutes: 500 },
  { to: "principals", rule: "without_delay", due_at: null, sent_at: null, state: "open_no_deadline", minutes_to_send: null, elapsed_minutes: 500 },
];
const pack: PackInput = {
  reference: "BR-30-0001", is_drill: false, noticed_at: "2030-03-13T00:30:00Z", nature: "A laptop with enquiry exports was lost.", data_classes: ["contact", "names_and_ids"],
  affected_count: 120, minors_affected: 14, containment: "Access revoked.", clocks, generated_at: "2030-03-13T09:00:00Z",
  notifications: [{ to: "college", sent_at: "2030-03-13T02:00:00Z", via: "phone", count: null, note: "Spoke to the registrar" }, { to: "principals", sent_at: "2030-03-13T03:00:00Z", via: "bulk", count: 3, note: null }],
};

describe("the incident pack", () => {
  const text = renderPack(pack);
  it("carries the count, the minors, the categories and the nature", () => {
    expect(text).toContain("Incident BR-30-0001");
    expect(text).toContain("People affected: 120 (minors: 14)");
    expect(text).toContain("Categories of data: Contact details, Names and identifiers");
    expect(text).toContain("What happened: A laptop with enquiry exports was lost.");
  });

  it("writes the times in India", () => {
    expect(text).toContain("Noticed: 13 Mar 2030, 06:00");
  });

  it("puts every clock on the timeline, with a deadline where there is one and 'without delay' where there is not", () => {
    expect(text).toContain("- The college: due 13 Mar 2030, 08:00; sent 13 Mar 2030, 07:30, 1 h 30 min after it was noticed");
    expect(text).toContain("- CERT-In: due 13 Mar 2030, 12:00; not sent, 8 h 20 min since it was noticed");
    expect(text).toContain("- Data Protection Board, first intimation: without delay; not sent");
    expect(text).toContain("- The people affected: without delay; not sent");
  });

  it("lists the notices with the count where there is one", () => {
    expect(text).toContain("- The college, 13 Mar 2030, 07:30, by phone: Spoke to the registrar");
    expect(text).toContain("- The people affected, 13 Mar 2030, 08:30, by bulk, 3 people");
  });

  it("prints a count for the people affected only: a notice to an office has the database's zero and says no number of people", () => {
    const t = renderPack({ ...pack, notifications: [{ to: "cert_in", sent_at: "2030-03-13T04:00:00Z", via: "filing", count: 0, note: null }, { to: "board_report", sent_at: "2030-03-13T05:00:00Z", via: "filing", count: 0, note: "Filed" }] });
    expect(t).toContain("- CERT-In, 13 Mar 2030, 09:30, by filing\n");
    expect(t).toContain("- Data Protection Board, detailed report, 13 Mar 2030, 10:30, by filing: Filed");
    expect(t).not.toMatch(/0 people/);
  });

  it("says so first when it is a rehearsal, and names no person", () => {
    expect(renderPack({ ...pack, is_drill: true }).split("\n")[0]).toBe("THIS IS A REHEARSAL. No real incident.");
    expect(text).not.toMatch(/Asha|NA-\d\d-/);
  });
});
