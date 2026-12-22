import { verhoeffCheckDigit } from "../aadhaar";
import { describe, expect, it } from "vitest";
import { BlindIndexer, protectContact, normalisePhone } from "../crypto/contact";
import { Envelope } from "../crypto/envelope";
import { LocalKeyProvider } from "../crypto/keys";
import {
  createLeadArgs, csvCell, filtersToQuery, isAdultOn, istDayStart, istWeek, istWeekday, leadsCsv, openNote, parseFilters, sealNote, toPgBytea, updateLeadContactArgs,
} from "./leads";

const provider = new LocalKeyProvider(Buffer.alloc(32, 9));
const LEAD = "77777777-7777-4777-8777-000000000001";
const setup = async () => {
  const dk = await provider.generateDataKey({ college: "stjohns", purpose: "blind-index" });
  return { env: new Envelope(provider, "stjohns"), bidx: await BlindIndexer.fromWrapped(provider, "stjohns", dk.wrapped) };
};

describe("duplicates: one phone in three spellings is one blind index (the bridge to dedupe.test.sql)", () => {
  it("gives the three formats the same index, so the database finds one candidate pair", async () => {
    const { bidx } = await setup();
    const a = bidx.phone("98765 43210");
    const b = bidx.phone("+91 9876543210");
    const c = bidx.phone("098765-43210");
    expect(a).not.toBeNull();
    expect(new Set([a, b, c]).size).toBe(1);
    expect(bidx.phone("98765 43211")).not.toBe(a);
  });

  it("gives each spelling the same stored index when it is protected for a lead", async () => {
    const { env, bidx } = await setup();
    const stored = await Promise.all(["98765 43210", "+91 9876543210", "(+91) 98765-43210"].map((p) => protectContact(env, bidx, LEAD, { phone: p })));
    expect(new Set(stored.map((s) => s.leads.phone_bidx)).size).toBe(1);
    expect(normalisePhone("98765 43210")).toBe("+919876543210");
  });
});

describe("the arguments the database is given for contact data", () => {
  it("come from protectContact: bytea text, a mask of the right shape, and no plain value anywhere", async () => {
    const { env, bidx } = await setup();
    const c = await protectContact(env, bidx, LEAD, { phone: "98765 43210", email: "Priya@Gmail.com" });
    const args = createLeadArgs({ id: LEAD, firstName: "Priya", dob: "2001-02-03", programmeIds: [] }, c);
    expect(args.p_phone_masked).toBe("98xxxxxx10");
    expect(args.p_email_masked).toBe("p***@g***.com");
    expect(String(args.p_phone_enc)).toMatch(/^\\x[0-9a-f]+$/);
    const text = JSON.stringify(args);
    expect(text).not.toContain("9876543210");
    expect(text).not.toContain("98765 43210");
    expect(text.toLowerCase()).not.toContain("priya@gmail");
    expect(args.p_assign_now).toBe(true);
    expect(args.p_source).toBe("walk-in");
  });

  it("send all three parts of a field or none, as the database requires", async () => {
    const { env, bidx } = await setup();
    const phoneOnly = updateLeadContactArgs(LEAD, await protectContact(env, bidx, LEAD, { phone: "9876543210" }));
    expect(phoneOnly.p_phone_enc).not.toBeNull();
    expect(phoneOnly.p_phone_bidx).not.toBeNull();
    expect(phoneOnly.p_phone_masked).not.toBeNull();
    expect([phoneOnly.p_email_enc, phoneOnly.p_email_bidx, phoneOnly.p_email_masked]).toEqual([null, null, null]);
  });

  it("the builders accept a ProtectedContact only (a phone number is a type error)", () => {
    // @ts-expect-error a plain number is not a ProtectedContact
    expect(() => createLeadArgs({ id: LEAD, firstName: "A", dob: null }, { phone: "9876543210" })).toThrow();
  });

  it("toPgBytea writes what fromPgBytea reads", () => {
    expect(toPgBytea(Buffer.from([1, 255]))).toBe("\\x01ff");
    expect(toPgBytea(null)).toBeNull();
  });
});

describe("notes", () => {
  it("never keep an Aadhaar number: the one a person typed is replaced before it is encrypted", async () => {
    const { env } = await setup();
    const n = "23456789012" + verhoeffCheckDigit("23456789012");
    const sealed = await sealNote(env, LEAD, `Aadhaar ${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)} sent, wants a hostel room`);
    expect(await openNote(env, LEAD, sealed)).toBe("Aadhaar [Aadhaar removed] sent, wants a hostel room");
  });
  it("open only under the lead they were written for", async () => {
    const { env } = await setup();
    const sealed = await sealNote(env, LEAD, "Wants a hostel room");
    expect(await openNote(env, LEAD, sealed)).toBe("Wants a hostel room");
    await expect(openNote(env, "77777777-7777-4777-8777-000000000002", sealed)).rejects.toThrow();
    expect(await openNote(env, LEAD, null)).toBeNull();
  });
});

describe("India time", () => {
  it("starts the IST day at 18:30 UTC the evening before", () => {
    expect(istDayStart(new Date("2026-12-19T03:00:00Z")).toISOString()).toBe("2026-12-18T18:30:00.000Z");
    expect(istDayStart(new Date("2026-12-19T18:29:00Z")).toISOString()).toBe("2026-12-18T18:30:00.000Z");
    expect(istDayStart(new Date("2026-12-19T18:31:00Z")).toISOString()).toBe("2026-12-19T18:30:00.000Z");
  });

  it("runs a week Monday to Sunday: a Saturday evening in UTC is already Sunday in India", () => {
    const w = istWeek(new Date("2026-12-19T19:00:00Z")); // Sunday 20 December 00:30 IST
    expect(w.days).toHaveLength(7);
    expect(w.from.toISOString()).toBe("2026-12-13T18:30:00.000Z"); // Monday 14 December 00:00 IST
    expect(w.to.toISOString()).toBe("2026-12-20T18:30:00.000Z");
    expect(istWeekday(w.days[0] as Date)).toBe(0);
    expect(istWeekday(w.days[6] as Date)).toBe(6);
  });
});

describe("filters", () => {
  const from = (q: string) => {
    const p = new URLSearchParams(q);
    return parseFilters((k) => p.get(k));
  };

  it("keep well-formed values and drop the rest", () => {
    expect(from("q=priya&stage=new&team_id=nope&owner_id=none&quick=mine&verified=maybe")).toEqual({ q: "priya", stage: "new", owner_id: "none", quick: "mine" });
    expect(from("programme_id=33333333-3333-4333-8333-000000000001&quick=drop table")).toEqual({ programme_id: "33333333-3333-4333-8333-000000000001" });
  });

  it("turn a day into the IST day start, and a 'to' day into the start of the day after", () => {
    const f = from("created_from=2026-12-14&created_to=2026-12-14");
    expect(f.created_from).toBe("2026-12-13T18:30:00.000Z");
    expect(f.created_to).toBe("2026-12-14T18:30:00.000Z");
    expect(filtersToQuery(f)).toBe("?created_from=2026-12-14&created_to=2026-12-14");
  });

  it("round trip through a query string, with extras", () => {
    const f = from("q=a%20b&stage=contacted");
    // The search text is a name or a phone number: it is never part of an address (security review, findings 2 and 3).
    expect(f.q).toBe("a b");
    expect(filtersToQuery(f, { page: "2", empty: undefined })).toBe("?stage=contacted&page=2");
    expect(filtersToQuery({})).toBe("");
  });
});

describe("the export file", () => {
  it("quotes what needs it and makes a formula into text", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    for (const f of ["=SUM(A1)", "+1+1", "-2", "@cmd", "\tx", "\rx"]) expect(csvCell(f).replace(/^"/, "").startsWith("'")).toBe(true);
    expect(csvCell(null)).toBe("");
  });

  it("has a header and one line a lead, in the masked form", () => {
    const csv = leadsCsv([
      { enquiry_ref: "NA-27-000001", first_name: "=HYPERLINK(1)", last_name: "Rao", phone_masked: "98xxxxxx10", email_masked: null, state: "Kerala", city: null, stage: "new", created_at: "2026-12-19T01:02:03Z" },
    ]);
    expect(csv).toBe("Reference,Name,Phone,Email,State,City,Stage,Added\r\nNA-27-000001,'=HYPERLINK(1) Rao,98xxxxxx10,,Kerala,,new,2026-12-19\r\n");
  });
});

describe("isAdultOn", () => {
  const today = new Date("2026-12-19T10:00:00Z");
  it("turns adult on the 18th birthday, not the day before", () => {
    expect(isAdultOn("2008-12-19", today)).toBe(true);
    expect(isAdultOn("2008-12-20", today)).toBe(false);
    expect(isAdultOn("2001-02-03", today)).toBe(true);
    expect(isAdultOn("2012-01-01", today)).toBe(false);
  });
  it("counts the birthday in India time, so the evening before in UTC is already the day", () => {
    expect(isAdultOn("2008-12-20", new Date("2026-12-19T19:00:00Z"))).toBe(true);
  });
  it("is false for a date that is not a date", () => {
    for (const bad of ["", "2001-13-01", "2001-02-30", "01/02/2001", "2001-2-3"]) expect(isAdultOn(bad, today), bad).toBe(false);
  });
});
