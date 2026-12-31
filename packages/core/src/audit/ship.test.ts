import { describe, expect, it } from "vitest";
import { GENESIS, auditHash, type AuditRow } from "./hash";
import { AuditChainBroken, MemoryObjectLockStore, objectKey, shipAudit, type AuditSource, type ShipBatch, type WireRow } from "./ship";

// A source over an in-memory log that builds real chained rows, and records what the job asks of it.
function makeSource(n: number) {
  const rows: WireRow[] = [];
  let prev: Buffer = GENESIS;
  const add = (action: string, extra: Partial<AuditRow> = {}) => {
    const r: AuditRow = {
      id: rows.length + 1, tenantId: "11111111-1111-4111-8111-000000000001", atMicros: 1_797_588_000_000_000n + BigInt(rows.length), actorKind: "system", actorId: null,
      actorLabel: "system:test", action, tableName: "leads", rowId: String(rows.length), fields: ["id"], reason: null, detailText: "{}", ip: null, userAgent: null, requestId: null, ...extra,
    };
    const hash = auditHash(prev, r);
    rows.push({ ...r, id: Number(r.id), atMicros: String(r.atMicros), prevHash: prev.toString("hex"), hash: hash.toString("hex") });
    prev = hash;
  };
  for (let i = 0; i < n; i++) add("insert");
  const calls = { batch: [] as { limit: number; tip: { id: number; hash: string } | null }[], commits: [] as Parameters<AuditSource["commit"]>[0][] };
  let failCommit = 0;
  const committed = new Set<string>();
  let tamper: ((r: WireRow[]) => void) | null = null;
  const source: AuditSource = {
    async batch(limit, tip) {
      calls.batch.push({ limit, tip });
      const from = tip ? tip.id + 1 : 1;
      const out = rows.filter((r) => r.id >= from).slice(0, limit).map((r) => ({ ...r }));
      tamper?.(out);
      const prevRow = rows.find((r) => r.id === from - 1);
      const b: ShipBatch = { ok: true, fromId: from, prevId: from - 1, prevHash: prevRow ? prevRow.hash : GENESIS.toString("hex"), toId: out.length ? (out.at(-1) as WireRow).id : from - 1, rows: out };
      return b;
    },
    async commit(c) {
      if (failCommit > 0) {
        failCommit--;
        throw new Error("database unreachable");
      }
      calls.commits.push(c);
      // what api.audit_ship_commit does: a range already recorded writes nothing
      const range = `${c.fromId}-${c.toId}`;
      if (committed.has(range)) return rows.length;
      committed.add(range);
      // and otherwise: the shipped row itself joins the log
      add("audit_shipped", { actorLabel: "system:audit-ship", tableName: null, rowId: null, fields: [], detailText: JSON.stringify({ to_id: c.toId, from_id: c.fromId }) });
      return rows.length;
    },
  };
  return { source, rows, calls, add, failNextCommit: (k = 1) => (failCommit = k), tamperWith: (f: ((r: WireRow[]) => void) | null) => (tamper = f) };
}

const NOW = new Date("2026-12-18T22:30:00Z");

describe("object keys", () => {
  it("sort by date, then by first id, so the newest object is the last key", () => {
    expect(objectKey(NOW, 1, 99)).toBe("audit/2026/12/18/000000000001-000000000099.jsonl");
    const keys = [objectKey(NOW, 100, 150), objectKey(NOW, 9, 99), objectKey(new Date("2026-12-19T00:00:00Z"), 151, 160)];
    expect([...keys].sort()).toEqual([keys[1], keys[0], keys[2]]);
  });
});

describe("shipAudit", () => {
  it("copies the rows since the last object to the bucket under a retention lock, then records it", async () => {
    const s = makeSource(5);
    const store = new MemoryObjectLockStore();
    const r = await shipAudit({ source: s.source, store, now: () => NOW, mode: "GOVERNANCE" });
    expect(r.status).toBe("shipped");
    const o = await store.latest();
    expect(o).toMatchObject({ key: objectKey(NOW, 1, 5), fromId: 1, toId: 5, mode: "GOVERNANCE" });
    expect(o?.lastHash).toBe((s.rows[4] as WireRow).hash);
    expect(o?.retainUntil.getTime()).toBe(NOW.getTime() + 365 * 86_400_000);
    const body = store.read(objectKey(NOW, 1, 5)).toString("utf8");
    expect(body.trim().split("\n")).toHaveLength(5);
    expect(JSON.parse(body.split("\n")[0] as string)).toMatchObject({ id: 1, hash: (s.rows[0] as WireRow).hash });
    expect(s.calls.commits).toEqual([{ fromId: 1, toId: 5, lastHash: (s.rows[4] as WireRow).hash, objectKey: objectKey(NOW, 1, 5), versionId: o?.versionId, sha256: o?.sha256 }]);
  });

  it("checks the chain itself before it uploads, and refuses what does not verify", async () => {
    const s = makeSource(5);
    s.tamperWith((rows) => ((rows[2] as WireRow).reason = "edited"));
    const store = new MemoryObjectLockStore();
    await expect(shipAudit({ source: s.source, store, now: () => NOW, mode: "GOVERNANCE" })).rejects.toThrow(AuditChainBroken);
    expect(await store.latest()).toBeNull();
    expect(s.calls.commits).toEqual([]);
  });

  it("fails loudly when the database says the chain is broken", async () => {
    const s = makeSource(3);
    const broken: AuditSource = { ...s.source, batch: async () => ({ ok: false, problem: "hash is not the hash of the row content", firstBadId: 2 }) };
    await expect(shipAudit({ source: broken, store: new MemoryObjectLockStore(), now: () => NOW, mode: "GOVERNANCE" })).rejects.toThrow(/row 2.*hash is not the hash/);
  });

  it("starts the next run after the tip the bucket reports, not the one the database remembers", async () => {
    const s = makeSource(5);
    const store = new MemoryObjectLockStore();
    await shipAudit({ source: s.source, store, now: () => NOW, mode: "GOVERNANCE" });
    s.add("insert");
    s.add("insert");
    const later = new Date("2026-12-19T22:30:00Z");
    const r = await shipAudit({ source: s.source, store, now: () => later, mode: "GOVERNANCE" });
    expect(r.status).toBe("shipped");
    const second = s.calls.batch.at(-1);
    expect(second?.tip).toEqual({ id: 5, hash: (s.rows[4] as WireRow).hash });
    // rows 6 (the audit_shipped row of the first run), 7 and 8
    expect((await store.latest())?.toId).toBe(8);
    expect(store.read(objectKey(later, 6, 8)).toString("utf8").trim().split("\n").map((l) => JSON.parse(l).action)).toEqual(["audit_shipped", "insert", "insert"]);
  });

  it("ships nothing when there is nothing new", async () => {
    const s = makeSource(0);
    const store = new MemoryObjectLockStore();
    expect((await shipAudit({ source: s.source, store, now: () => NOW, mode: "GOVERNANCE" })).status).toBe("nothing");
    expect(await store.latest()).toBeNull();
  });

  it("records an object the last run uploaded but could not commit, then carries on", async () => {
    const s = makeSource(5);
    const store = new MemoryObjectLockStore();
    s.failNextCommit();
    await expect(shipAudit({ source: s.source, store, now: () => NOW, mode: "GOVERNANCE" })).rejects.toThrow("database unreachable");
    expect((await store.latest())?.toId).toBe(5); // the object is in the bucket
    expect(s.calls.commits).toEqual([]); // and not yet in the log
    const r = await shipAudit({ source: s.source, store, now: () => new Date(NOW.getTime() + 60_000), mode: "GOVERNANCE" });
    expect(s.calls.commits[0]).toMatchObject({ fromId: 1, toId: 5, objectKey: objectKey(NOW, 1, 5) }); // reconciled first
    expect(r.status).toBe("shipped"); // then the audit_shipped row it created went out too
    expect((await store.latest())?.fromId).toBe(6);
  });

  it("does not commit when the upload fails", async () => {
    const s = makeSource(5);
    const store = new MemoryObjectLockStore();
    store.failNextPut = true;
    await expect(shipAudit({ source: s.source, store, now: () => NOW, mode: "GOVERNANCE" })).rejects.toThrow("bucket unreachable");
    expect(s.calls.commits).toEqual([]);
  });

  it("refuses a retention under 365 days and an unknown lock mode", async () => {
    const s = makeSource(2);
    const store = new MemoryObjectLockStore();
    await expect(shipAudit({ source: s.source, store, now: () => NOW, mode: "GOVERNANCE", retentionDays: 364 })).rejects.toThrow(/365/);
    await expect(shipAudit({ source: s.source, store, now: () => NOW, mode: "NONE" as "GOVERNANCE" })).rejects.toThrow(/mode/);
    expect(s.calls.batch).toEqual([]);
  });

  it("passes the batch size on", async () => {
    const s = makeSource(10);
    await shipAudit({ source: s.source, store: new MemoryObjectLockStore(), now: () => NOW, mode: "GOVERNANCE", limit: 4 });
    expect(s.calls.batch[0]?.limit).toBe(4);
    expect(s.rows.filter((r) => r.action === "insert").length).toBe(10);
  });
});

// The same checks the live test runs against the real bucket (infra/test/live/audit-ship.int.test.ts), here against the stand-in,
// so the stand-in that the tests above rely on is held to what S3 Object Lock does.
describe("the Object Lock stand-in behaves like the bucket", () => {
  const put = (store: MemoryObjectLockStore, key: string, retainUntil: Date, mode: "GOVERNANCE" | "COMPLIANCE" = "GOVERNANCE") =>
    store.put({ key, body: Buffer.from("x\n"), sha256: "a".repeat(64), fromId: 1, toId: 1, lastHash: "b".repeat(64), retainUntil, mode });

  it("refuses to overwrite a key", async () => {
    const store = new MemoryObjectLockStore(() => NOW.getTime());
    await put(store, "k", new Date(NOW.getTime() + 1e9));
    await expect(put(store, "k", new Date(NOW.getTime() + 1e9))).rejects.toThrow(/exists/);
  });

  it("refuses to delete a version while it is retained, and allows it after", async () => {
    let t = NOW.getTime();
    const store = new MemoryObjectLockStore(() => t);
    const o = await put(store, "k", new Date(NOW.getTime() + 1000));
    expect(() => store.deleteVersion("k", o.versionId)).toThrow(/AccessDenied/);
    t += 2000;
    store.deleteVersion("k", o.versionId);
    expect(await store.latest()).toBeNull();
  });

  it("lets governance retention be bypassed with the permission, never compliance", async () => {
    const store = new MemoryObjectLockStore(() => NOW.getTime());
    const g = await put(store, "g", new Date(NOW.getTime() + 1e9), "GOVERNANCE");
    const c = await put(store, "c", new Date(NOW.getTime() + 1e9), "COMPLIANCE");
    expect(() => store.deleteVersion("c", c.versionId, { bypassGovernance: true })).toThrow(/AccessDenied/);
    store.deleteVersion("g", g.versionId, { bypassGovernance: true });
  });

  it("will not shorten a retention", async () => {
    const store = new MemoryObjectLockStore(() => NOW.getTime());
    await put(store, "k", new Date(NOW.getTime() + 1e9));
    expect(() => store.shortenRetention("k", new Date(NOW.getTime() + 1))).toThrow(/AccessDenied/);
  });
});
