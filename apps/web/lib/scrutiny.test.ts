import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sealValue } from "./apply-save";
import { askable, firstToCheck, HIDDEN, nextToCheck, openTyped, spanText, toTick, type Entry } from "./scrutiny";
import { cryptoEnv, ENV } from "./test-support";

const entry = (type: string, over: Partial<Entry> = {}): Entry => ({ type, for: "all", mandatory: true, document: null, newer: null, deficiency: null, ...over }) as Entry;
const file = (verification_status: "pending" | "verified" | "rejected", rejection_code: string | null = null, rejection_reason: string | null = null) =>
  ({ id: "d", content_type: "image/jpeg", source: "upload", issuer: null, uploaded_at: "", verification_status, rejection_code, rejection_reason, decided_at: null, decided_by_name: null }) as Entry["document"];
const asked = (reason_code: string, note: string | null = null, message = "sent") => ({ reason_code, note, raised_at: "", message, code: message === "none" ? "no_template" : null }) as Entry["deficiency"];

describe("what is left to check", () => {
  const docs = [entry("class_10", { document: file("verified") }), entry("class_12", { document: file("pending") }), entry("photo"), entry("signature", { document: file("pending") })];

  it("opens the first undecided file, and after a decision the next one, going round", () => {
    expect(firstToCheck(docs)).toBe("class_12");
    expect(nextToCheck(docs, "class_12")).toBe("signature");
    expect(nextToCheck(docs, "signature")).toBe("class_12");
  });

  it("has nothing next when the open file is the only one, so the page asks or finishes", () => {
    expect(nextToCheck([entry("class_12", { document: file("pending") }), entry("photo")], "class_12")).toBeNull();
    expect(firstToCheck([entry("photo")])).toBeNull();
  });
});

describe("what can be asked for", () => {
  it("offers a rejected file and a missing one, never a verified, undecided or scanning one", () => {
    expect(askable(entry("photo"))).toBe(true);
    expect(askable(entry("photo", { document: file("rejected", "unclear") }))).toBe(true);
    expect(askable(entry("photo", { document: file("verified") }))).toBe(false);
    expect(askable(entry("photo", { document: file("pending") }))).toBe(false);
    expect(askable(entry("photo", { newer: "checking" }))).toBe(false);
  });

  it("does not offer what is already asked, unless the reason has changed since", () => {
    expect(askable(entry("photo", { deficiency: asked("missing") }))).toBe(false);
    expect(askable(entry("photo", { document: file("rejected", "unclear"), deficiency: asked("unclear") }))).toBe(false);
    expect(askable(entry("photo", { document: file("rejected", "cut_off"), deficiency: asked("unclear") }))).toBe(true);
    expect(askable(entry("photo", { document: file("rejected", "other", "new words"), deficiency: asked("other", "old words") }))).toBe(true);
  });

  it("offers again what was asked when no message went, but never a verified, undecided or scanning file", () => {
    for (const message of ["none", "failed"]) {
      expect(askable(entry("photo", { deficiency: asked("missing", null, message) }))).toBe(true);
      expect(askable(entry("photo", { document: file("rejected", "unclear"), deficiency: asked("unclear", null, message) }))).toBe(true);
      expect(askable(entry("photo", { document: file("pending"), deficiency: asked("missing", null, message) }))).toBe(false);
      expect(askable(entry("photo", { newer: "checking", deficiency: asked("missing", null, message) }))).toBe(false);
    }
    expect(askable(entry("photo", { deficiency: asked("missing", null, "queued") }))).toBe(false);
  });

  it("ticks the rejected and the missing mandatory ones, and leaves the optional missing ones", () => {
    expect(toTick(entry("photo"))).toBe(true);
    expect(toTick(entry("migration", { mandatory: false }))).toBe(false);
    expect(toTick(entry("migration", { mandatory: false, document: file("rejected", "unclear") }))).toBe(true);
  });
});

describe("how long", () => {
  it("says minutes, then hours, then days, in the person's language", () => {
    expect(spanText(5, "en")).toBe("5 min");
    expect(spanText(150, "en")).toBe("3 h");
    expect(spanText(5 * 1440, "en")).toBe("5 d");
    expect(spanText(5, "hi")).toBe("5 मिनट");
  });
});

describe("what the applicant wrote", () => {
  beforeEach(async () => {
    for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("opens a sealed value under the profile and the field it was sealed for", async () => {
    const lead = "11111111-1111-4111-8111-111111111111";
    const typed = { category: "obc_ncl", category_certificate_no: await sealValue(lead, "category_certificate_no", "OBC-77") };
    expect(await openTyped(lead, "category_certificate", typed)).toEqual([
      { key: "category", value: "obc_ncl" },
      { key: "category_certificate_no", value: "OBC-77" },
    ]);
  });

  it("says nothing was written, that a value is not for this person, and that one could not be opened", async () => {
    const lead = "11111111-1111-4111-8111-111111111111";
    const other = await sealValue("22222222-2222-4222-8222-222222222222", "passport_no", "P1234567");
    expect(await openTyped(lead, "passport", { nationality: null, passport_no: HIDDEN })).toEqual([
      { key: "nationality", value: null },
      { key: "passport_no", value: HIDDEN },
    ]);
    expect(await openTyped(lead, "passport", { nationality: "Indian", passport_no: other })).toEqual([
      { key: "nationality", value: "Indian" },
      { key: "passport_no", value: "unreadable" },
    ]);
  });

  it("names the marks of a subject under the class they belong to", async () => {
    const rows = await openTyped("x", "class_12", { board: "CBSE", school: "Model", year: "2022", percentage: "91.50", subjects: [{ name: "Physics", marks: 88, out_of: 100 }] });
    expect(rows.map((r) => r.key)).toEqual(["class12_board", "class12_school", "class12_year", "class12_percentage", "class12_subjects"]);
    expect(rows.at(-1)!.value).toBe("Physics 88/100");
  });
});
