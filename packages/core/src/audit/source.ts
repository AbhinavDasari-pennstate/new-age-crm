import type { AuditSource, CommitArgs, ShipBatch } from "./ship";

// The database side of the daily shipper: api.audit_ship_batch and api.audit_ship_commit over PostgREST, as service_role.
// Only the worker holds the service key; nothing in the browser can reach these functions (they are revoked from every other role).

export type PostgrestSourceOptions = { baseUrl: string; serviceKey: string; fetch?: typeof fetch };

const parseOrNull = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

export function postgrestAuditSource(o: PostgrestSourceOptions): AuditSource {
  if (!o.baseUrl || !o.serviceKey) throw new Error("postgrestAuditSource needs a base URL and a service key");
  const base = o.baseUrl.replace(/\/+$/, "");
  const doFetch = o.fetch ?? fetch;

  async function rpc(fn: string, body: unknown): Promise<unknown> {
    const res = await doFetch(`${base}/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: o.serviceKey, authorization: `Bearer ${o.serviceKey}`, "content-type": "application/json", "content-profile": "api" },
      body: JSON.stringify(body),
    });
    const json = parseOrNull(await res.text());
    if (!res.ok) {
      const code = typeof json === "object" && json !== null && "code" in json ? String((json as { code: unknown }).code) : "no code";
      throw new Error(`${fn} answered ${res.status} (${code})`);
    }
    return json;
  }

  return {
    async batch(limit, tip) {
      const r = await rpc("audit_ship_batch", { p_limit: limit, p_tip_id: tip?.id ?? null, p_tip_hash: tip?.hash ?? null });
      if (typeof r !== "object" || r === null || typeof (r as { ok?: unknown }).ok !== "boolean") throw new Error("audit_ship_batch gave an unexpected answer");
      return r as ShipBatch;
    },
    async commit(c: CommitArgs) {
      const r = await rpc("audit_ship_commit", { p_from_id: c.fromId, p_to_id: c.toId, p_last_hash: c.lastHash, p_object_key: c.objectKey, p_version_id: c.versionId, p_sha256: c.sha256 });
      if (typeof r !== "number") throw new Error("audit_ship_commit gave an unexpected answer");
      return r;
    },
  };
}
