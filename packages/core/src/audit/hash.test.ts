import { describe, expect, it } from "vitest";
import { GENESIS, auditHash, canonical, verifyChain, type AuditRow } from "./hash";

// The same two rows sit in supabase/tests/database/audit_chain.test.sql, which computes their hashes in SQL
// (app.audit_hash). Both must give these values: the TypeScript here is how a shipped file is checked later.
// 2026-12-18T10:00:00Z in seconds since the epoch, as microseconds.
const T0 = BigInt(Date.UTC(2026, 11, 18, 10, 0, 0)) * 1000n;

const GOLDEN_1: AuditRow = {
  id: 1,
  tenantId: "11111111-1111-4111-8111-000000000001",
  atMicros: T0 + 123456n,
  actorKind: "user",
  actorId: "44444444-4444-4444-8444-000000000001",
  actorLabel: null,
  action: "reveal",
  tableName: "lead_contact",
  rowId: "77777777-7777-4777-8777-000000000001",
  fields: ["phone_enc"],
  reason: "parent called back, wanted to confirm",
  detailText: '{"field": "phone"}',
  ip: "203.0.113.9",
  userAgent: "Mozilla/5.0 \u00e9",
  requestId: "req-123",
};
const GOLDEN_2: AuditRow = {
  id: 2,
  tenantId: null,
  atMicros: T0 + 1_000_000n,
  actorKind: "system",
  actorId: null,
  actorLabel: "system:audit-ship",
  action: "audit_shipped",
  tableName: null,
  rowId: null,
  fields: [],
  reason: null,
  detailText: '{"to_id": 1, "from_id": 1}',
  ip: null,
  userAgent: null,
  requestId: null,
};
const PREV_2 = Buffer.from("ab" + "cd".repeat(31), "hex");

describe("audit hash", () => {
  it("builds the canonical text with length-prefixed fields, '-' for null and microsecond time", () => {
    expect(canonical(GOLDEN_2)).toBe("1:2|-|16:1797588001000000|6:system|-|17:system:audit-ship|13:audit_shipped|-|-|0:|-|26:{\"to_id\": 1, \"from_id\": 1}|-|-|-");
  });

  it("counts a field's length in UTF-8 bytes, not characters", () => {
    expect(canonical(GOLDEN_1)).toContain("|14:Mozilla/5.0 \u00e9|");
  });

  it("gives the value SQL gives for the first golden row", () => {
    expect(auditHash(GENESIS, GOLDEN_1).toString("hex")).toBe("5c71c1e7372de694832ddd71ffa133382a4d05d24eb1144d3447cfa7599c8ff0");
  });

  it("gives the value SQL gives for the second golden row (nulls, empty fields, a system actor)", () => {
    expect(auditHash(PREV_2, GOLDEN_2).toString("hex")).toBe("a4345edac1a587da827ed42885f1e15231c314b978c75193ec61565976b76396");
  });

  it("is not fooled by a separator inside a value", () => {
    const a = canonical({ ...GOLDEN_2, reason: "a|b", rowId: "c" });
    const b = canonical({ ...GOLDEN_2, reason: "a", rowId: "b|c" });
    expect(a).not.toBe(b);
  });
});

describe("verifyChain", () => {
  const rows = (): (AuditRow & { prevHash: Buffer; hash: Buffer })[] => {
    const out: (AuditRow & { prevHash: Buffer; hash: Buffer })[] = [];
    let prev: Buffer = GENESIS;
    for (const base of [GOLDEN_1, GOLDEN_2, { ...GOLDEN_2, id: 3, reason: "third" }, { ...GOLDEN_2, id: 4, reason: "fourth" }]) {
      const hash = auditHash(prev, base);
      out.push({ ...base, prevHash: prev, hash });
      prev = hash;
    }
    return out;
  };

  it("accepts an intact chain from the genesis hash", () => {
    expect(verifyChain(rows(), GENESIS)).toEqual({ ok: true, checked: 4, firstBadId: null, problem: null });
  });

  it("names the row whose content was edited", () => {
    const r = rows();
    r[2] = { ...(r[2] as (typeof r)[number]), reason: "edited" };
    expect(verifyChain(r, GENESIS)).toMatchObject({ ok: false, firstBadId: 3, problem: "hash is not the hash of the row content" });
  });

  it("names the row after a deleted one", () => {
    const r = rows();
    r.splice(1, 1);
    expect(verifyChain(r, GENESIS)).toMatchObject({ ok: false, firstBadId: 3, problem: "id is not the next id after row 1" });
  });

  it("names a row whose prev_hash was changed", () => {
    const r = rows();
    r[3] = { ...(r[3] as (typeof r)[number]), prevHash: Buffer.alloc(32, 1) };
    expect(verifyChain(r, GENESIS)).toMatchObject({ ok: false, firstBadId: 4, problem: "prev_hash is not the hash of row 3" });
  });

  it("checks a later file against the hash the file before it ended on", () => {
    const r = rows();
    const second = r.slice(2);
    expect(verifyChain(second, (r[1] as (typeof r)[number]).hash, 2)).toMatchObject({ ok: true, checked: 2 });
    expect(verifyChain(second, Buffer.alloc(32, 9), 2)).toMatchObject({ ok: false, firstBadId: 3 });
  });
});
