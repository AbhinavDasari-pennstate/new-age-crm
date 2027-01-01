import { runPaymentNightly } from "@newage/core/payments";
import { ID } from "@newage/core/rbac";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAlertWatcher } from "../src/audit-alerts";
import { applicationState, FORGET_CHECKS, paymentsOf } from "./payments-fixture";
import { paymentsWorld, sql, type World } from "./payments-support";
import { apiUrl, rpc, serviceKey, staffToken } from "./privacy-support";
import { stackFetch } from "./support/stack";

// R2-M6, the nightly check through PostgREST with the local stand-in of the gateway: a capture the webhook never brought is recorded, a payment
// the gateway has and we do not know is a gap the accounts officer and the director see, and the alert line is there. The rows are SQL, so this
// runs in the postgrest-flows job.
let w: World;

beforeAll(async () => {
  w = await paymentsWorld(1);
  sql(FORGET_CHECKS);
});
afterAll(async () => void (await w?.close()));

type Checks = {
  granted: boolean;
  code: string;
  checks?: { day: string; status: string; recovered: number }[];
  open?: { kind: string; gateway_payment_id: string; gateway_paise: number | null }[];
};
const checks = async (staffId: string): Promise<Checks> => {
  const r = await rpc<Checks>(staffToken(staffId), "payment_checks");
  expect(r.status).toBe(200);
  return r.json;
};

const indiaDay = (at: number): string => new Date(at + 19_800_000).toISOString().slice(0, 10);

describe("the nightly check", () => {
  it("records a missed capture, opens a gap for a payment we do not know, and tells the accounts officer and the director once", async () => {
    const a = w.applicants[0]!;
    const { orderId } = await w.order(a);
    w.gateway.pay(orderId);
    const strange = w.gateway.pay(null, { amount: 77_700 });

    const today = indiaDay(Date.now());
    const night = new Date(`${indiaDay(Date.now() + 86_400_000)}T03:00:00+05:30`);
    expect(await runPaymentNightly(w.rt, night)).toEqual({ checked: 1, failed: 0 });
    expect(sql(paymentsOf(a.applicationId))).toBe("captured:true");
    expect(sql(applicationState(a.applicationId))).toBe("fee_paid:1");

    for (const staffId of [ID.staff.ACC, ID.staff.DIR]) {
      const seen = await checks(staffId);
      expect(seen.granted).toBe(true);
      expect(seen.checks?.[0]).toMatchObject({ day: today, status: "done" });
      expect(seen.checks?.[0]?.recovered).toBeGreaterThanOrEqual(1);
      expect(seen.open).toContainEqual(expect.objectContaining({ kind: "unknown_payment", gateway_payment_id: strange.id, gateway_paise: 77_700 }));
    }
    expect((await checks(ID.staff.CNS_A)).granted).toBe(false);

    const lines: [string, unknown][] = [];
    const watch = createAlertWatcher({ baseUrl: apiUrl, serviceKey, fetch: stackFetch, log: { error: (e, f) => void lines.push([e, f]), info: () => undefined } });
    await watch();
    expect(lines).toContainEqual(["audit.alert", { alertKind: "payment_gap" }]);

    // The same night again finds nothing due.
    expect(await runPaymentNightly(w.rt, night)).toEqual({ checked: 0, failed: 0 });
  });
});
