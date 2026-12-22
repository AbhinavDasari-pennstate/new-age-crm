import { AuditChainBroken, postgrestAuditSource, shipAudit, type AuditSource, type LockMode, type ObjectLockStore } from "@newage/core/audit";
import { auditStore, awsSettings } from "@newage/core/aws";
import type { Logger } from "@newage/core/observability";

// The daily copy of the audit log to the Object Lock bucket (R1-M4; how one shipment works is in core/audit/ship.ts). Staging and
// production only: there is no bucket anywhere else. It runs when the worker starts and a day after each success.
//
// Two workers overlap for a moment in a rolling deploy. Both may ship the same rows: each object is checked against the chain before
// it goes up and no key is ever overwritten, so the worst case is rows held twice, or one worker refused the key (an alert, then a
// retry that finds the other's object).

/** A shipment holds at most this many rows. A full one means more are waiting. */
const BATCH = 5000;
export const SHIP_EVERY_MS = 86_400_000;
export const SHIP_RETRY_MS = 3_600_000;

export type Shipper = { source: AuditSource; store: ObjectLockStore; mode: LockMode };

/** What the shipper needs, or null where there is nothing to ship to. On staging and production a missing setting is an error. */
export async function auditShipper(env: Record<string, string | undefined>): Promise<Shipper | null> {
  const appEnv = env.APP_ENV?.trim();
  if (appEnv !== "staging" && appEnv !== "production") return null;
  const s = awsSettings(env, "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "AUDIT_BUCKET", "AWS_REGION");
  return {
    source: postgrestAuditSource({ baseUrl: `${s.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1`, serviceKey: s.SUPABASE_SERVICE_ROLE_KEY }),
    store: await auditStore(env),
    mode: appEnv === "production" ? "COMPLIANCE" : "GOVERNANCE",
  };
}

/** Ships until a shipment comes back short, so a busy day does not wait for tomorrow. Returns the rows shipped. */
export async function shipBacklog(d: Shipper): Promise<number> {
  let rows = 0;
  for (;;) {
    const r = await shipAudit({ ...d, limit: BATCH });
    if (r.status === "nothing") return rows;
    rows += r.rows;
    if (r.rows < BATCH) return rows;
  }
}

export function startAuditShipper(d: Shipper & { log: Pick<Logger, "info" | "error"> }): void {
  const run = async (): Promise<void> => {
    let wait = SHIP_EVERY_MS;
    try {
      d.log.info("audit_ship.done", { count: await shipBacklog(d) });
    } catch (e) {
      wait = SHIP_RETRY_MS;
      d.log.error("audit_ship.failed", { err: e });
      // One error line a day is below the error alarm, so a failed shipment goes to the audit alert alarm, which fires on one.
      d.log.error("audit.alert", { alertKind: e instanceof AuditChainBroken ? "chain_broken" : "ship_failed" });
    }
    setTimeout(() => void run(), wait);
  };
  void run();
}
