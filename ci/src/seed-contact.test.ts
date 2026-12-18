import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Envelope, LocalKeyProvider, fromPgBytea } from "../../packages/core/src/crypto";
import { COLLEGE, ROOT_LABEL, seedContact } from "./seed-contact";

// The seed the dump-scan CI job loads before it dumps the database: leads whose contact data went through the product's own
// protectContact, and the needles (the plaintext phones and emails) the scan then looks for. If the seed leaked a needle
// itself, the dump scan would fail for the wrong reason, so the seed is held to the same standard.
const hex = (s: string) => Buffer.from(s).toString("hex");

describe("seedContact", () => {
  it("makes a tenant, its settings and leads whose contact rows are ciphertext", async () => {
    const { sql, needles } = await seedContact();
    expect(needles.length).toBeGreaterThanOrEqual(8);
    expect(sql).toMatch(/insert into app\.tenants/);
    expect(sql).toMatch(/insert into app\.settings/);
    expect(sql).toMatch(/insert into app\.leads/);
    expect(sql).toMatch(/insert into app\.lead_contact/);
    for (const n of needles) {
      expect(sql.includes(n), `needle in the clear: line ${needles.indexOf(n) + 1}`).toBe(false);
      expect(sql.toLowerCase().includes(hex(n)), `needle as hex: line ${needles.indexOf(n) + 1}`).toBe(false);
    }
  });

  it("covers phones in the forms people type them, an alternate phone and an email", async () => {
    const { needles } = await seedContact();
    expect(needles.some((n) => /^\+91 \d{5} \d{5}$/.test(n))).toBe(true);
    expect(needles.some((n) => /^0\d{10}$/.test(n))).toBe(true);
    expect(needles.some((n) => /^[6-9]\d{9}$/.test(n))).toBe(true);
    expect(needles.some((n) => /^\+91[6-9]\d{9}$/.test(n))).toBe(true);
    expect(needles.some((n) => /^[^@\s]+@example\.test$/.test(n))).toBe(true);
  });

  it("stores ciphertext that opens, for that lead only, with the key the seed names", async () => {
    const { sql, needles } = await seedContact();
    const provider = new LocalKeyProvider(createHash("sha256").update(ROOT_LABEL).digest());
    const env = new Envelope(provider, COLLEGE);
    const row = /insert into app\.lead_contact[^;]*?\('([0-9a-f-]{36})', '[0-9a-f-]{36}', '(\\x[0-9a-f]+)'/s.exec(sql);
    expect(row).not.toBeNull();
    const [, leadId, phoneEnc] = row as RegExpExecArray;
    const plain = await env.decrypt(fromPgBytea(phoneEnc as string), { field: "phone", subjectId: leadId as string });
    expect(needles).toContain(plain);
    await expect(env.decrypt(fromPgBytea(phoneEnc as string), { field: "phone", subjectId: "00000000-0000-4000-8000-000000000000" })).rejects.toThrow();
  });

  it("gives every lead a blind index and a masked copy that is not the number", async () => {
    const { sql, needles } = await seedContact();
    expect(sql).toMatch(/phone_bidx/);
    const masked = [...sql.matchAll(/'(\d{2}x+\d{2}|\+\d+x+\d{2})'/g)].map((m) => m[1] as string);
    expect(masked.length).toBeGreaterThanOrEqual(3);
    for (const m of masked) expect(needles).not.toContain(m);
  });
});
