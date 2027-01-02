import type { PaymentsApi } from "./api";
import { applyPayment } from "./apply";
import { GatewayError } from "./gateway";
import type { PaymentGateway } from "./types";

// The nightly check (blueprint 7.17a). The database says which days are due. For each: the gateway's payments are listed, the captures we
// missed are applied, the settlements of the day and the day before are read, and one call compares. A day that fails is recorded and the next
// is still tried; the failed one stays due until it is checked.

// India is five and a half hours ahead of UTC, all year.
const IST_SECONDS = 19_800;
const DAY_SECONDS = 86_400;
// An authorisation can be captured up to three days after it is made, so the list starts that early.
const LOOK_BACK_DAYS = 3;

/** The first and last second of an India day ("YYYY-MM-DD"), in unix seconds. */
export function indiaDayBounds(day: string): { from: number; to: number } {
  const from = Date.parse(`${day}T00:00:00Z`) / 1000 - IST_SECONDS;
  return { from, to: from + DAY_SECONDS - 1 };
}
const daysBefore = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY_SECONDS * 1000).toISOString().slice(0, 10);

export type NightlyPass = { checked: number; failed: number };

export async function runPaymentNightly(d: { gateway: PaymentGateway; api: PaymentsApi }, now?: Date): Promise<NightlyPass> {
  const out: NightlyPass = { checked: 0, failed: 0 };
  for (const day of (await d.api.reconcileDue(now)).days) {
    try {
      await check(d, day, now);
      out.checked += 1;
    } catch (err) {
      out.failed += 1;
      // If even this cannot be written, the day is still due at the next look.
      await d.api.reconcileFailed(day, err instanceof GatewayError ? err.code : "check_failed", now).catch(() => undefined);
    }
  }
  return out;
}

async function check(d: { gateway: PaymentGateway; api: PaymentsApi }, day: string, now?: Date): Promise<void> {
  const rows = await d.gateway.listPayments(indiaDayBounds(daysBefore(day, LOOK_BACK_DAYS)).from, indiaDayBounds(day).to);
  let recovered = 0;
  for (const id of await d.api.reconcileMissing(rows)) {
    const r = await applyPayment(d, id, undefined, now);
    if (r.status === "captured" || r.status === "duplicate" || r.status === "no_seat" || r.status === "refunded") recovered += 1;
  }
  const settlements = [...(await d.gateway.settlements(daysBefore(day, 1))), ...(await d.gateway.settlements(day))];
  await d.api.reconcile(day, rows, settlements, recovered, now);
}
