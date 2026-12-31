import { describe, expect, it } from "vitest";
import { askedCount, documentRows, FETCH_OUTCOMES, parseMyDocuments, type DocApplication, type DocFile } from "./documents";
import { askLine, copy, fetchLine, statusLine } from "./documents-copy";

const NOW = Date.parse("2026-12-22T10:00:00Z");
const file = (over: Partial<DocFile> = {}): DocFile => ({
  id: "d1", type: "class_10", source: "upload", issuer: null, scanStatus: "clean", scanNote: null, verification: "pending", rejectionReason: null, rejectionCode: null,
  uploadedAt: "2026-12-22T09:59:00Z", scannedAt: "2026-12-22T09:59:30Z", ...over,
});
const application = (over: Partial<DocApplication> = {}): DocApplication => ({
  id: "a1", number: "APP-1", child: null, programmes: [{ en: "BSc Physics", hi: "बीएससी" }], open: true, consentNeeded: false, decided: false,
  required: [{ type: "class_10", whom: "all" }], documents: [], asked: [], ...over,
});
const only = (documents: DocFile[], over: Partial<DocApplication> = {}) => documentRows(application({ documents, ...over }), NOW)[0]!;

describe("what my_documents answers", () => {
  const raw = {
    digilocker: true,
    applications: [
      {
        application_id: "a1", application_number: "APP-1", child: "Maya", programmes: [{ en: "BSc Physics", hi: "बीएससी" }], open: true, consent_needed: false, decided: true,
        required: [{ type: "class_10", for: "all" }, { type: "aadhaar", for: "all" }, { type: "passport", for: "nri_foreign" }],
        asked: [{ type: "class_12", reason_code: "missing", note: null, raised_at: "2026-12-22T09:00:00Z" }, { type: "aadhaar", reason_code: "missing" }, { type: "photo", reason_code: "something new" }],
        documents: [{ id: "d1", type: "class_10", source: "upload", issuer: null, scan_status: "refused", scan_note: "aadhaar", verification_status: "pending", rejection_reason: null, rejection_code: "unclear", uploaded_at: "2026-12-22T09:00:00Z", scanned_at: "2026-12-22T09:00:10Z" }],
      },
    ],
  };

  it("is read into the page's own shape, leaving out a type the code does not know", () => {
    expect(parseMyDocuments(raw)).toEqual({
      digilocker: true,
      applications: [
        {
          id: "a1", number: "APP-1", child: "Maya", programmes: [{ en: "BSc Physics", hi: "बीएससी" }], open: true, consentNeeded: false, decided: true,
          required: [{ type: "class_10", whom: "all" }, { type: "passport", whom: "nri_foreign" }],
          documents: [{ id: "d1", type: "class_10", source: "upload", issuer: null, scanStatus: "refused", scanNote: "aadhaar", verification: "pending", rejectionReason: null, rejectionCode: "unclear", uploadedAt: "2026-12-22T09:00:00Z", scannedAt: "2026-12-22T09:00:10Z" }],
          asked: [{ type: "class_12", reason: "missing", note: null }, { type: "photo", reason: "other", note: null }],
        },
      ],
    });
  });

  it("is nothing at all when it is not the shape the code knows", () => {
    for (const bad of [null, 3, [], {}, { applications: "x" }]) expect(parseMyDocuments(bad)).toBeNull();
    expect(parseMyDocuments({ digilocker: false, applications: [] })).toEqual({ digilocker: false, applications: [] });
  });

  it("says when only the person's agreement is missing", () => {
    const shut = parseMyDocuments({ ...raw, applications: [{ ...raw.applications[0], open: false, consent_needed: true }] });
    expect(shut?.applications[0]).toMatchObject({ open: false, consentNeeded: true });
  });
});

describe("the rows of one application", () => {
  it("run: for everyone, only if it applies, only for NRI and foreign, then what exists but is not asked for", () => {
    const app = application({
      required: [{ type: "passport", whom: "nri_foreign" }, { type: "income_certificate", whom: "if_applies" }, { type: "class_10", whom: "all" }, { type: "photo", whom: "all" }],
      documents: [file({ type: "migration" })],
    });
    expect(documentRows(app, NOW).map((r) => [r.type, r.group])).toEqual([
      ["class_10", "all"], ["photo", "all"], ["income_certificate", "if_applies"], ["passport", "nri_foreign"], ["migration", "extra"],
    ]);
  });

  it.each<[string, DocFile[], string]>([
    ["nothing sent", [], "none"],
    ["uploaded and waiting", [file({ scanStatus: "pending" })], "checking"],
    ["started and never finished", [file({ scanStatus: "pending", uploadedAt: null })], "unfinished"],
    ["refused", [file({ scanStatus: "refused", scanNote: "locked" })], "refused"],
    ["a virus", [file({ scanStatus: "infected" })], "infected"],
    ["could not be checked", [file({ scanStatus: "error", scanNote: "unscannable" })], "error"],
    ["clean and not looked at", [file()], "received"],
    ["verified", [file({ verification: "verified" })], "verified"],
    ["sent back", [file({ verification: "rejected", rejectionReason: "Blurred" })], "rejected"],
    ["from DigiLocker", [file({ source: "digilocker", issuer: "CBSE" })], "digilocker"],
    ["from DigiLocker and verified", [file({ source: "digilocker", issuer: "CBSE", verification: "verified" })], "verified"],
    ["from DigiLocker and sent back", [file({ source: "digilocker", verification: "rejected", rejectionReason: "Old" })], "rejected"],
  ])("%s", (_name, documents, kind) => {
    expect(only(documents).status.kind).toBe(kind);
  });

  it("say so after five minutes of waiting, not before", () => {
    const waiting = (seconds: number) => only([file({ scanStatus: "pending", uploadedAt: new Date(NOW - seconds * 1000).toISOString() })]).status;
    expect(waiting(299)).toEqual({ kind: "checking", late: false });
    expect(waiting(301)).toEqual({ kind: "checking", late: true });
  });

  it("show the newer attempt, and that the college still has the earlier file", () => {
    for (const newer of [
      file({ id: "d2", scanStatus: "pending" }),
      file({ id: "d2", scanStatus: "refused", scanNote: "aadhaar" }),
      file({ id: "d2", scanStatus: "infected" }),
      file({ id: "d2", scanStatus: "error" }),
      file({ id: "d2", scanStatus: "pending", uploadedAt: null }),
    ]) {
      const row = only([file({ uploadedAt: "2026-12-01T09:00:00Z" }), newer]);
      expect(row).toMatchObject({ hasEarlier: true, openId: "d1" });
      expect(row.status.kind).not.toBe("received");
      expect(row.sentAt).toBe(newer.uploadedAt ?? "2026-12-01T09:00:00Z");
    }
    expect(only([file()])).toMatchObject({ hasEarlier: false, openId: "d1" });
    expect(only([file({ scanStatus: "pending" })])).toMatchObject({ hasEarlier: false, openId: null });
  });

  it("do not ask for the same file again when nothing can be sent", () => {
    const half = file({ id: "d2", scanStatus: "pending", uploadedAt: null });
    expect(only([half], { open: false }).status.kind).toBe("none");
    expect(only([file({ verification: "verified" }), half]).status.kind).toBe("verified");
  });

  it("take no new file once verified, or once the application is not open", () => {
    expect(only([]).canSend).toBe(true);
    expect(only([file()]).canSend).toBe(true);
    expect(only([file({ verification: "verified" })]).canSend).toBe(false);
    expect(only([], { open: false }).canSend).toBe(false);
  });
});

describe("a DigiLocker fetch that was never finished", () => {
  const half = file({ id: "d2", source: "digilocker", issuer: "CBSE", scanStatus: "pending", uploadedAt: null, scannedAt: null });

  it("is as if it had not happened: not 'choose the same file again'", () => {
    expect(only([half])).toMatchObject({ status: { kind: "none" }, sentAt: null, openId: null, hasEarlier: false });
    expect(only([file({ source: "upload" }), half])).toMatchObject({ status: { kind: "received" }, hasEarlier: false });
  });

  it("adds no row of its own for a type nobody asked for", () => {
    expect(documentRows(application({ documents: [{ ...half, type: "class_12" }] }), NOW).map((r) => r.type)).toEqual(["class_10"]);
  });

  it("that did finish and was turned away gets the same sentence as an upload", () => {
    const refused = only([file({ source: "digilocker", issuer: "CBSE", scanStatus: "refused", scanNote: "aadhaar" })]);
    expect(statusLine(refused.status, true, "en").text).toBe(Object.values(copy("en").refused.aadhaar).join(" "));
  });
});

describe("the main button is for what the college is waiting on", () => {
  const app = application({ required: [{ type: "class_10", whom: "all" }, { type: "income_certificate", whom: "if_applies" }, { type: "passport", whom: "nri_foreign" }] });
  const todo = (documents: DocFile[]) => Object.fromEntries(documentRows({ ...app, documents }, NOW).map((r) => [r.type, r.todo]));

  it("a document asked from everyone that has not been sent, and not the conditional ones", () => {
    expect(todo([])).toEqual({ class_10: true, income_certificate: false, passport: false });
  });

  it.each([
    ["refused", { scanStatus: "refused", scanNote: "locked" }],
    ["infected", { scanStatus: "infected" }],
    ["not checked", { scanStatus: "error" }],
    ["rejected", { verification: "rejected", rejectionReason: "Blurred" }],
    ["left unfinished", { scanStatus: "pending", uploadedAt: null }],
  ] as const)("any row that was %s, whoever it is asked from", (_why, over) => {
    expect(todo([file({ type: "income_certificate", ...over })]).income_certificate).toBe(true);
  });

  it.each([
    ["being checked", { scanStatus: "pending" }],
    ["received", {}],
    ["checked by the college", { verification: "verified" }],
    ["from DigiLocker", { source: "digilocker", issuer: "CBSE" }],
  ] as const)("not a row that is %s", (_why, over) => {
    expect(todo([file({ ...over })]).class_10).toBe(false);
  });
});

describe("the line after coming back from DigiLocker", () => {
  it("names the document, says what happened, and points at sending a file where one can be sent", () => {
    expect(fetchLine("ok", "class_12", true, "en")).toEqual({ ok: true, text: "Class 12 marksheet: fetched from DigiLocker. We are checking the file." });
    expect(fetchLine("name_mismatch", "class_10", true, "en")).toEqual({ ok: false, text: "Class 10 marksheet: the name on it in DigiLocker is not the name on this application, so we did not take it. Send a file instead." });
    expect(fetchLine("unavailable", "class_10", false, "en")!.text).toBe("Class 10 marksheet: DigiLocker could not be reached.");
  });

  it.each(["none", "name_mismatch", "dob_mismatch", "declined", "unavailable", "failed"])("%s ends with sending a file instead, in both languages", (dl) => {
    expect(fetchLine(dl, "class_10", true, "en")!.text.endsWith(" Send a file instead.")).toBe(true);
    expect(fetchLine(dl, "class_10", true, "hi")!.text.endsWith(" इसकी जगह फ़ाइल भेजें।")).toBe(true);
  });

  it.each(["ok", "too_many", "closed", "consent_needed", "verified"])("%s does not, where another file would not help", (dl) => {
    expect(fetchLine(dl, "class_10", true, "en")!.text).not.toContain("Send a file");
  });

  it.each([
    [undefined, "class_10"], ["ok", undefined], ["ok", "passport"], ["ok", "aadhaar"], ["toString", "class_10"], ["hello", "class_10"], ["ok", "__proto__"],
  ])("says nothing for %s and %s from the address", (dl, doc) => {
    expect(fetchLine(dl, doc, true, "en")).toBeNull();
  });

  it("has words for every way a fetch can end", () => {
    for (const lang of ["en", "hi"] as const) expect(Object.keys(copy(lang).fetch.said).sort()).toEqual([...FETCH_OUTCOMES].sort());
  });
});

describe("the words for each status", () => {
  const line = (documents: DocFile[], lang: "en" | "hi" = "en") => statusLine(only(documents).status, true, lang);

  it("say what happened and what to do, in English", () => {
    expect(line([])).toEqual({ tone: "muted", text: "Not sent yet." });
    expect(line([file({ scanStatus: "pending" })]).text).toBe("Checking the file. This usually takes a minute.");
    expect(line([file({ scanStatus: "pending", uploadedAt: "2026-12-22T09:00:00Z" })]).text).toContain("longer than usual");
    expect(line([file({ scanStatus: "pending", uploadedAt: null })]).text).toBe("Not finished. Choose the same file again and we carry on where it stopped.");
    expect(line([file()]).text).toBe("Received. The college will look at it.");
    expect(line([file({ verification: "verified" })])).toEqual({ tone: "ok", text: "Checked by the college." });
    expect(line([file({ verification: "rejected", rejectionReason: "<b>Blurred</b>" })])).toEqual({ tone: "hot", text: "Please send this again: <b>Blurred</b>" });
    expect(line([file({ verification: "rejected" })]).text).toBe("Please send this again.");
    expect(line([file({ source: "digilocker", issuer: "CBSE" })]).text).toBe("Issuer verified: CBSE (from DigiLocker).");
    expect(line([file({ scanStatus: "infected" })]).text).toContain("virus");
  });

  it.each<[Partial<DocFile>, string]>([
    [{ scanStatus: "pending", uploadedAt: null }, "Not finished."],
    [{ scanStatus: "infected" }, "We found a virus in this file, so we did not keep it."],
    [{ scanStatus: "error" }, "We could not check this file."],
    [{ scanStatus: "refused", scanNote: "aadhaar" }, "We found a number that looks like an Aadhaar number, so we did not keep the file."],
    [{ scanStatus: "refused", scanNote: "locked" }, "This PDF has a password, so we did not keep it."],
    [{ scanStatus: "refused", scanNote: "unreadable" }, "This file could not be read as a PDF or a photo."],
    [{ scanStatus: "refused", scanNote: "missing" }, "The file did not arrive whole."],
    [{ verification: "rejected", rejectionReason: "Blurred" }, "The college sent this back: Blurred"],
    [{ verification: "rejected" }, "The college sent this back."],
  ])("keep the reason and ask for nothing where nothing can be sent: %o", (over, text) => {
    const { status } = only([file(over)]);
    expect(statusLine(status, false, "en")).toEqual({ ...statusLine(status, true, "en"), text });
    expect(statusLine(status, false, "hi").text).not.toMatch(/भेजें|चुनें/);
  });

  it("have one sentence for each reason a file is turned away", () => {
    const refused = (scanNote: DocFile["scanNote"]) => line([file({ scanStatus: "refused", scanNote })]).text;
    expect(refused("aadhaar")).toContain("Aadhaar number");
    expect(refused("locked")).toContain("password");
    expect(refused("wrong_type")).toBe(refused("unreadable"));
    expect(refused("wrong_type")).toContain("PDF or a photo");
    expect(refused("changed")).toBe(refused("missing"));
    expect(refused("changed")).toContain("did not arrive whole");
    expect(refused(null)).toBe(line([file({ scanStatus: "error" })]).text);
  });

  it("have Hindi for every key, and no jargon or dashes in either", () => {
    const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : typeof v === "function" ? [String((v as (a: string) => string)("x"))] : Object.values(v as object).flatMap(strings));
    const keys = (v: object, at = ""): string[] => Object.entries(v).flatMap(([k, x]) => (typeof x === "object" ? keys(x as object, `${at}${k}.`) : [`${at}${k}`]));
    expect(keys(copy("hi")).sort()).toEqual(keys(copy("en")).sort());
    for (const s of strings(copy("hi"))) expect(s).toMatch(/\p{Script=Devanagari}/u);
    for (const s of [...strings(copy("en")), ...strings(copy("hi"))]) expect(s).not.toMatch(/[\u2013\u2014]|\bscan|multipart|malware|upload session/i);
  });
});

describe("what the college asked for, and taking a file back", () => {
  const ask = { type: "transfer_certificate" as const, reason: "missing" as const, note: null };

  it("gives an asked type that is on no list its own row, waiting for the person", () => {
    const rows = documentRows(application({ asked: [ask] }), NOW);
    expect(rows.map((r) => r.type)).toEqual(["transfer_certificate", "class_10"]);
    expect(rows[0]).toMatchObject({ group: "extra", ask, todo: true, canSend: true });
    expect(rows[1]!.ask).toBeNull();
  });

  it("puts the rows the college asked for first, sent back and missing alike, and keeps the order of the rest", () => {
    const required = (["class_10", "class_12", "photo", "signature"] as const).map((type) => ({ type, whom: "all" as const }));
    const app = application({ required, documents: [file({ type: "photo", verification: "rejected" })], asked: [ask, { type: "photo", reason: "unclear", note: null }] });
    expect(documentRows(app, NOW).map((r) => r.type)).toEqual(["photo", "transfer_certificate", "class_10", "class_12", "signature"]);
  });

  it("counts what is still on the person: not what is being checked after they sent it", () => {
    const app = application({ asked: [ask, { type: "class_10", reason: "unclear", note: "Blurred" }], documents: [file({ scanStatus: "pending" })] });
    expect(askedCount(documentRows(app, NOW))).toBe(1);
  });

  it("lets a file be taken back only while nothing of the application is decided and files are not shut", () => {
    expect(only([file()]).removeId).toBe("d1");
    expect(only([file({ scanStatus: "pending" })]).removeId).toBe("d1");
    // The database says it: a file since replaced was decided too, and the list no longer has it.
    expect(only([file()], { decided: true }).removeId).toBeNull();
    expect(only([file()], { open: false }).removeId).toBeNull();
    // Without the agreement nothing can be sent, and what is there can still be taken back.
    expect(only([file()], { open: false, consentNeeded: true }).removeId).toBe("d1");
    expect(only([]).removeId).toBeNull();
  });

  it("says why a file was sent back in the reader's language, then the officer's own words", () => {
    const row = only([file({ verification: "rejected", rejectionCode: "cut_off", rejectionReason: "The bottom is missing" })]);
    expect(statusLine(row.status, true, "en").text).toBe("Please send this again: Part of it is cut off. The college wrote: The bottom is missing");
    expect(statusLine(row.status, true, "hi").text).toBe("इसे दोबारा भेजें: इसका कुछ हिस्सा कटा हुआ है। कॉलेज ने लिखा: The bottom is missing");
    expect(statusLine(only([file({ verification: "rejected", rejectionCode: "other", rejectionReason: "Old format" })]).status, false, "en").text).toBe("The college sent this back: The college wrote: Old format");
    expect(askLine(ask, "en")).toBe("The college asks for this. It does not have it yet.");
    expect(askLine({ type: "photo", reason: "unclear", note: "Too dark" }, "en")).toBe("The college asks for this. It is not clear enough to read. The college wrote: Too dark");
  });
});
