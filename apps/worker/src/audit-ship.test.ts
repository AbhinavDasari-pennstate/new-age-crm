import { auditHash, GENESIS, MemoryObjectLockStore, type AuditRow, type AuditSource, type ShipBatch, type WireRow } from "@newage/core/audit";
import { auditStore } from "@newage/core/aws";
import { createLogger } from "@newage/core/observability";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditShipper, shipBacklog, startAuditShipper } from "./audit-ship";

vi.mock("@newage/core/aws", async (original) => {
  const real = await original<typeof import("@newage/core/aws")>();
  return { ...real, auditStore: vi.fn(real.auditStore) };
});
const info = vi.fn();
const error = vi.fn();
vi.mock("@newage/core/observability-node", () => ({ initServerObservability: () => ({ log: { info, error }, flush: async () => {} }) }));

const argv = process.argv;
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  process.argv = argv;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const SETTINGS = { SUPABASE_URL: "https://db.test/", SUPABASE_SERVICE_ROLE_KEY: "service-key", AUDIT_BUCKET: "audit-bucket", AWS_REGION: "ap-south-1" };

// A log of n real chained rows, read back the way api.audit_ship_batch gives them.
function logOf(n: number) {
  const rows: WireRow[] = [];
  let prev: Buffer = GENESIS;
  for (let i = 1; i <= n; i++) {
    const r: AuditRow = { id: i, tenantId: "11111111-1111-4111-8111-000000000001", atMicros: 1_797_588_000_000_000n + BigInt(i), actorKind: "system", actorId: null, actorLabel: "system:test", action: "insert", tableName: "leads", rowId: String(i), fields: ["id"], reason: null, detailText: "{}", ip: null, userAgent: null, requestId: null };
    const hash = auditHash(prev, r);
    rows.push({ ...r, id: i, atMicros: String(r.atMicros), prevHash: prev.toString("hex"), hash: hash.toString("hex") });
    prev = hash;
  }
  const batch = vi.fn(async (limit: number, tip: { id: number; hash: string } | null): Promise<ShipBatch> => {
    const from = tip ? tip.id + 1 : 1;
    const out = rows.slice(from - 1, from - 1 + limit);
    return { ok: true, fromId: from, prevId: from - 1, prevHash: rows[from - 2]?.hash ?? GENESIS.toString("hex"), toId: from - 1 + out.length, rows: out };
  });
  const source: AuditSource = { batch, commit: async () => 1 };
  return { source, batch };
}

const logger = () => {
  const lines: Record<string, unknown>[] = [];
  return { lines, log: createLogger({ sink: (l) => lines.push(JSON.parse(l) as Record<string, unknown>) }) };
};

describe("auditShipper", () => {
  it.each(["dev", "test", "preview", ""])("has nothing to ship to when APP_ENV is '%s', and asks for no setting", async (appEnv) => {
    expect(await auditShipper({ APP_ENV: appEnv })).toBeNull();
    expect(auditStore).not.toHaveBeenCalled();
  });

  it.each([["staging", "GOVERNANCE"], ["production", "COMPLIANCE"]])("in %s locks in %s mode, reading the log with the service key", async (appEnv, mode) => {
    const calls: [string, string | null][] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push([url, new Headers(init.headers).get("authorization")]);
      return Response.json({ ok: true, fromId: 1, prevId: 0, prevHash: "", toId: 0, rows: [] });
    });
    const env = { ...SETTINGS, APP_ENV: appEnv };
    const shipper = await auditShipper(env);
    expect(shipper?.mode).toBe(mode);
    expect(auditStore).toHaveBeenCalledWith(env);
    await shipper?.source.batch(5000, null);
    expect(calls).toEqual([["https://db.test/rest/v1/rpc/audit_ship_batch", "Bearer service-key"]]);
  });

  it("names every missing setting", async () => {
    await expect(auditShipper({ APP_ENV: "staging" })).rejects.toThrow("Missing configuration: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, AUDIT_BUCKET, AWS_REGION");
    await expect(auditShipper({ ...SETTINGS, APP_ENV: "production", AUDIT_BUCKET: "" })).rejects.toMatchObject({ code: "AUDIT_BUCKET" });
  });
});

describe("shipBacklog", () => {
  it.each([[10_003, 3, 3], [5000, 1, 2], [4, 1, 1]])("ships %i rows in %i objects, stopping at the first short batch", async (rows, objects, reads) => {
    const { source, batch } = logOf(rows);
    const store = new MemoryObjectLockStore();
    const put = vi.spyOn(store, "put");
    expect(await shipBacklog({ source, store, mode: "GOVERNANCE" })).toBe(rows);
    expect(put).toHaveBeenCalledTimes(objects);
    expect(batch).toHaveBeenCalledTimes(reads);
    expect(batch.mock.calls.every(([limit]) => limit === 5000)).toBe(true);
  });
});

describe("startAuditShipper", () => {
  it("ships at once and then daily; a failure raises the audit alert and is tried again within the hour", async () => {
    vi.useFakeTimers();
    const { source, batch } = logOf(3);
    const store = new MemoryObjectLockStore();
    store.failNextPut = true;
    const { lines, log } = logger();
    const said = () => lines.splice(0).map((l) => [l.level, l.event, l.alertKind ?? l.count ?? l.errorName]);

    startAuditShipper({ source, store, mode: "COMPLIANCE", log });
    await vi.advanceTimersByTimeAsync(0);
    expect(said()).toEqual([["error", "audit_ship.failed", "Error"], ["error", "audit.alert", "ship_failed"]]);
    await vi.advanceTimersByTimeAsync(3_599_999);
    expect(batch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(said()).toEqual([["info", "audit_ship.done", 3]]);
    await vi.advanceTimersByTimeAsync(86_399_999);
    expect(batch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(batch).toHaveBeenCalledTimes(3);
    expect(said()).toEqual([["info", "audit_ship.done", 0]]);
  });

  it("says the chain is broken when it is", async () => {
    vi.useFakeTimers();
    const source: AuditSource = { batch: async () => ({ ok: false, problem: "hash mismatch", firstBadId: 2 }), commit: async () => 1 };
    const { lines, log } = logger();
    startAuditShipper({ source, store: new MemoryObjectLockStore(), mode: "GOVERNANCE", log });
    await vi.advanceTimersByTimeAsync(0);
    expect(lines).toContainEqual(expect.objectContaining({ level: "error", event: "audit.alert", alertKind: "chain_broken" }));
  });
});

describe("the worker", () => {
  async function start(env: Record<string, string>) {
    vi.useFakeTimers();
    vi.resetModules();
    for (const [k, v] of Object.entries({ MESSAGING_PROVIDER: "none", ...env })) vi.stubEnv(k, v);
    // No job name: the worker runs as the service.
    process.argv = argv.slice(0, 2);
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return Response.json(url.endsWith("audit_ship_batch") ? { ok: true, fromId: 1, prevId: 0, prevHash: "", toId: 0, rows: [] } : url.endsWith("svc_recent_alerts") ? [] : 0);
    });
    await import("./index");
    await vi.advanceTimersByTimeAsync(0);
    return { exit, calls };
  }

  it("ends, naming the setting, when staging cannot ship", async () => {
    const { exit } = await start({ ...SETTINGS, APP_ENV: "staging", AUDIT_BUCKET: "" });
    expect(exit).toHaveBeenCalledWith(1);
    expect(error).toHaveBeenCalledWith("audit_ship.config_invalid", { err: expect.objectContaining({ code: "AUDIT_BUCKET" }) });
  });

  it("ships the audit log when it starts in production", async () => {
    const { auditStore: mocked } = await import("@newage/core/aws");
    vi.mocked(mocked).mockResolvedValueOnce(new MemoryObjectLockStore());
    vi.resetModules();
    const { exit, calls } = await start({ ...SETTINGS, APP_ENV: "production" });
    expect(exit).not.toHaveBeenCalled();
    expect(calls).toContain("https://db.test/rest/v1/rpc/audit_ship_batch");
  });
});
