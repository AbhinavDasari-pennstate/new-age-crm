import { describe, expect, it } from "vitest";
import { postgrestAuditSource } from "./source";

// The daily job reads the log through api.audit_ship_batch and records each shipped object through api.audit_ship_commit,
// as service_role, over PostgREST. These pin the request each call makes and that a failure never leaks the key.
const KEY = "service-role-key-for-test";
type Call = { url: string; init: RequestInit };
function fake(status: number, body: unknown) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}
const headers = (c: Call) => c.init.headers as Record<string, string>;

describe("postgrestAuditSource", () => {
  it("asks api.audit_ship_batch for rows after the bucket's tip, as service_role", async () => {
    const batch = { ok: true, fromId: 11, prevId: 10, prevHash: "ab".repeat(32), toId: 12, rows: [] };
    const { calls, fetchFn } = fake(200, batch);
    const src = postgrestAuditSource({ baseUrl: "https://db.example.test/rest/v1/", serviceKey: KEY, fetch: fetchFn });
    expect(await src.batch(500, { id: 10, hash: "ab".repeat(32) })).toEqual(batch);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://db.example.test/rest/v1/rpc/audit_ship_batch");
    expect(calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ p_limit: 500, p_tip_id: 10, p_tip_hash: "ab".repeat(32) });
    const h = headers(calls[0] as Call);
    expect(h["content-profile"]).toBe("api");
    expect(h.apikey).toBe(KEY);
    expect(h.authorization).toBe(`Bearer ${KEY}`);
    expect(h["content-type"]).toBe("application/json");
  });

  it("sends nulls for an empty bucket, so the database starts from the genesis hash", async () => {
    const { calls, fetchFn } = fake(200, { ok: true, fromId: 1, prevId: 0, prevHash: "00".repeat(32), toId: 0, rows: [] });
    await postgrestAuditSource({ baseUrl: "https://db.example.test/rest/v1", serviceKey: KEY, fetch: fetchFn }).batch(5000, null);
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ p_limit: 5000, p_tip_id: null, p_tip_hash: null });
  });

  it("returns a broken-chain answer as it is, for shipAudit to refuse", async () => {
    const broken = { ok: false, problem: "hash is not the hash of the row content", firstBadId: 72 };
    const { fetchFn } = fake(200, broken);
    expect(await postgrestAuditSource({ baseUrl: "https://db.example.test/rest/v1", serviceKey: KEY, fetch: fetchFn }).batch(10, null)).toEqual(broken);
  });

  it("records a shipped object through api.audit_ship_commit", async () => {
    const { calls, fetchFn } = fake(200, 5);
    const src = postgrestAuditSource({ baseUrl: "https://db.example.test/rest/v1", serviceKey: KEY, fetch: fetchFn });
    const id = await src.commit({ fromId: 11, toId: 12, lastHash: "cd".repeat(32), objectKey: "audit/2026/12/19/000000000011-000000000012.jsonl", versionId: "v1", sha256: "ef".repeat(32) });
    expect(id).toBe(5);
    expect(calls[0]?.url).toBe("https://db.example.test/rest/v1/rpc/audit_ship_commit");
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      p_from_id: 11, p_to_id: 12, p_last_hash: "cd".repeat(32), p_object_key: "audit/2026/12/19/000000000011-000000000012.jsonl", p_version_id: "v1", p_sha256: "ef".repeat(32),
    });
    expect(headers(calls[0] as Call)["content-profile"]).toBe("api");
  });

  it("fails on an HTTP error with the status and PostgREST's code, and never the key", async () => {
    const { fetchFn } = fake(403, { code: "42501", message: "permission denied for function audit_ship_batch", details: null });
    const src = postgrestAuditSource({ baseUrl: "https://db.example.test/rest/v1", serviceKey: KEY, fetch: fetchFn });
    const err = await src.batch(10, null).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).toMatch(/audit_ship_batch/);
    expect(err?.message).toMatch(/403/);
    expect(err?.message).toMatch(/42501/);
    expect(err?.message).not.toContain(KEY);
  });

  it("fails when the answer is not what the function returns", async () => {
    const { fetchFn } = fake(200, "nope");
    await expect(postgrestAuditSource({ baseUrl: "https://db.example.test/rest/v1", serviceKey: KEY, fetch: fetchFn }).batch(10, null)).rejects.toThrow(/unexpected/);
    const c = fake(200, { id: "x" });
    await expect(postgrestAuditSource({ baseUrl: "https://db.example.test/rest/v1", serviceKey: KEY, fetch: c.fetchFn }).commit({ fromId: 1, toId: 1, lastHash: "a", objectKey: "k", versionId: "v", sha256: "s" })).rejects.toThrow(/unexpected/);
  });

  it("refuses an empty key or base URL up front", () => {
    expect(() => postgrestAuditSource({ baseUrl: "", serviceKey: KEY })).toThrow();
    expect(() => postgrestAuditSource({ baseUrl: "https://db.example.test/rest/v1", serviceKey: "" })).toThrow();
  });
});
