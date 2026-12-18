import { describe, expect, it } from "vitest";
import { BlindIndexer, fromPgBytea, maskEmail, maskPhone, normaliseEmail, normalisePhone, protectContact, revealContact } from "./contact";
import { Envelope } from "./envelope";
import { LocalKeyProvider } from "./keys";

const root = Buffer.alloc(32, 7);
const provider = new LocalKeyProvider(root);
const LEAD = "77777777-7777-4777-8777-000000000001";

const indexer = async (college = "stjohns") => {
  const dk = await provider.generateDataKey({ college, purpose: "blind-index" });
  return BlindIndexer.fromWrapped(provider, college, dk.wrapped);
};

describe("phone normalisation", () => {
  it.each([
    "+91 98765 43210",
    "+919876543210",
    "098765 43210",
    "09876543210",
    "9876543210",
    "98765-43210",
    "(+91) 98765.43210",
    "0091 9876543210",
    "91 98765 43210",
    " 98765 43210 ",
  ])("reads %j as +919876543210", (raw) => {
    expect(normalisePhone(raw)).toBe("+919876543210");
  });

  it("keeps a number from another country as it is, in E.164", () => {
    expect(normalisePhone("+1 (415) 555-0123")).toBe("+14155550123");
    expect(normalisePhone("0044 20 7946 0958")).toBe("+442079460958");
  });

  it("gives null for something that is not a phone number, instead of guessing", () => {
    for (const bad of ["", "abc", "12345", "5876543210", "98765 43210 ext 5", "+91 9876", "+9198765432101234"]) expect(normalisePhone(bad), bad).toBeNull();
  });

  it("does not take a 91 at the front of a ten digit number for a country code", () => {
    expect(normalisePhone("9198765432")).toBe("+919198765432");
  });
});

describe("email normalisation", () => {
  it("trims and lowercases", () => {
    expect(normaliseEmail("  Priya.Sharma@Gmail.COM ")).toBe("priya.sharma@gmail.com");
  });
  it("gives null for a string that is not an address", () => {
    for (const bad of ["", "priya", "a@b", "@gmail.com", "a b@gmail.com", "a@@gmail.com"]) expect(normaliseEmail(bad), bad).toBeNull();
  });
});

describe("blind index", () => {
  it("is equal for every written form of one number, so a duplicate can be found without the number", async () => {
    const b = await indexer();
    const forms = ["+91 98765 43210", "098765 43210", "98765-43210", "+919876543210", "0091 98765 43210"];
    const set = new Set(forms.map((f) => b.phone(f)));
    expect(set.size).toBe(1);
    expect([...set][0]).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("is equal for one address in any case", async () => {
    const b = await indexer();
    expect(b.email("Priya@Gmail.com ")).toBe(b.email("priya@gmail.com"));
  });

  it("differs for different numbers, and between a phone and an email that read the same", async () => {
    const b = await indexer();
    expect(b.phone("9876543210")).not.toBe(b.phone("9876543211"));
    expect(b.phone("9876543210")).not.toBe(b.email("9876543210@x.com"));
  });

  it("differs between colleges and between keys, so a leaked index of one college says nothing about another", async () => {
    const a = await indexer("stjohns");
    const b = await indexer("stmarys");
    const c = await indexer("stjohns");
    expect(a.phone("9876543210")).not.toBe(b.phone("9876543210"));
    expect(a.phone("9876543210")).not.toBe(c.phone("9876543210"));
  });

  it("is not a plain hash of the number: it needs the key", async () => {
    const { createHash } = await import("node:crypto");
    const b = await indexer();
    expect(b.phone("9876543210")).not.toBe(createHash("sha256").update("+919876543210").digest("base64url"));
  });

  it("gives null when there is nothing to index", async () => {
    const b = await indexer();
    expect(b.phone("not a number")).toBeNull();
    expect(b.email("nope")).toBeNull();
  });

  it("refuses a wrapped key made for another college", async () => {
    const dk = await provider.generateDataKey({ college: "stjohns", purpose: "blind-index" });
    await expect(BlindIndexer.fromWrapped(provider, "stmarys", dk.wrapped)).rejects.toThrow();
  });

  it("refuses a wrapped field-encryption key used as a blind-index key", async () => {
    const dk = await provider.generateDataKey({ college: "stjohns", purpose: "field-encryption" });
    await expect(BlindIndexer.fromWrapped(provider, "stjohns", dk.wrapped)).rejects.toThrow();
  });
});

describe("masks", () => {
  it("shows the first two and last two digits of a phone", () => {
    expect(maskPhone("+919876543210")).toBe("98xxxxxx10");
    expect(maskPhone("098765 43210")).toBe("98xxxxxx10");
  });
  it("masks a foreign number and an unreadable one without leaking the middle", () => {
    expect(maskPhone("+14155550123")).toBe("+14xxxxxxx23");
    expect(maskPhone("98765 43210 ext 5")).toBe("98xxxxxxx05");
    expect(maskPhone("123")).toBe("xxx");
  });
  it("shows the first letter of the name and of the domain, and the ending", () => {
    expect(maskEmail("Priya.Sharma@gmail.com")).toBe("p***@g***.com");
    expect(maskEmail("a@college.ac.in")).toBe("a***@c***.in");
    expect(maskEmail("x@localhost")).toBe("x***@l***");
  });
  it("never contains the middle of what it hides", () => {
    expect(maskPhone("+919876543210")).not.toContain("7654");
    expect(maskEmail("priya.sharma@gmail.com")).not.toContain("riya");
  });
});

describe("protectContact and revealContact", () => {
  const setup = async () => ({ env: new Envelope(provider, "stjohns"), bidx: await indexer("stjohns") });

  it("returns the columns for lead_contact and leads, none of them holding the number", async () => {
    const { env, bidx } = await setup();
    const out = await protectContact(env, bidx, LEAD, { phone: "+91 98765 43210", email: "Priya@Gmail.com", altPhone: "09123456789" });
    expect(Object.keys(out.leadContact).sort()).toEqual(["alt_phone_enc", "email_enc", "phone_enc"]);
    expect(Object.keys(out.leads).sort()).toEqual(["email_bidx", "email_masked", "phone_bidx", "phone_masked"]);
    expect(out.leads.phone_masked).toBe("98xxxxxx10");
    expect(out.leads.email_masked).toBe("p***@g***.com");
    const all = JSON.stringify(out, (_k, v) => (Buffer.isBuffer(v) ? v.toString("hex") + v.toString("latin1") : v));
    for (const secret of ["9876543210", "priya", "9123456789"]) expect(all.toLowerCase()).not.toContain(secret);
  });

  it("leaves a column null when the value was not given", async () => {
    const { env, bidx } = await setup();
    const out = await protectContact(env, bidx, LEAD, { phone: "9876543210" });
    expect(out.leadContact.email_enc).toBeNull();
    expect(out.leadContact.alt_phone_enc).toBeNull();
    expect(out.leads.email_bidx).toBeNull();
    expect(out.leads.email_masked).toBeNull();
  });

  it("stores a number it cannot read, encrypted and masked, with no index", async () => {
    const { env, bidx } = await setup();
    const out = await protectContact(env, bidx, LEAD, { phone: "98765 43210 ext 5" });
    expect(out.leadContact.phone_enc).toBeInstanceOf(Buffer);
    expect(out.leads.phone_bidx).toBeNull();
    expect(out.leads.phone_masked).toBe("98xxxxxxx05");
  });

  it("reveals what api.reveal hands back, and nothing when it refuses", async () => {
    const { env, bidx } = await setup();
    const out = await protectContact(env, bidx, LEAD, { phone: "+91 98765 43210" });
    const hex = "\\x" + (out.leadContact.phone_enc as Buffer).toString("hex");
    const granted = await revealContact(env, async () => ({ granted: true, code: "ok", ciphertext: hex }), "phone", LEAD, "parent called back");
    expect(granted).toEqual({ granted: true, value: "+91 98765 43210" });
    const refused = await revealContact(env, async () => ({ granted: false, code: "rate_limited", ciphertext: null }), "phone", LEAD, "parent called back");
    expect(refused).toEqual({ granted: false, code: "rate_limited" });
  });

  it("does not decrypt a ciphertext that belongs to another lead", async () => {
    const { env, bidx } = await setup();
    const out = await protectContact(env, bidx, LEAD, { phone: "9876543210" });
    const hex = "\\x" + (out.leadContact.phone_enc as Buffer).toString("hex");
    await expect(revealContact(env, async () => ({ granted: true, code: "ok", ciphertext: hex }), "phone", "77777777-7777-4777-8777-000000000002", "parent called back")).rejects.toThrow();
  });

  it("reads PostgREST's bytea text", () => {
    expect(fromPgBytea("\\x0a0b0c")).toEqual(Buffer.from([10, 11, 12]));
    expect(() => fromPgBytea("0a0b0c")).toThrow();
  });
});
