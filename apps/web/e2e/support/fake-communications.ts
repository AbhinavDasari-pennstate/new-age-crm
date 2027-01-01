// api.communications (20270101220000_communications.sql) for the end-to-end run: fixed counts in the function's shape, refused with its codes
// (mfa_required, not_permitted, bad_range) for the same people. It proves nothing about the counting; the pgTAP file does. The figures are a
// college's month: email has sent nothing, SMS has no read reports, and email replies and opens are not measured.
import { aal2, has, ok, type Who } from "./fake-leads";

const D = 86_400_000;
const WIDE = ["DIR", "LDR", "ADM", "DPO", "MKM", "MKE"];
const REFUSED = (code: string) => ok({ granted: false, code });
const day = (t: number): string => new Date(t + 330 * 60_000).toISOString().slice(0, 10);

const figures = (sent: number, delivered: number, read: number | null, failed: number, replied: number | null, opt: number, refused: number | null) =>
  ({ sent, delivered, read, failed, replied, opt_outs: opt, template_refused: refused });
const CHANNELS = (empty: boolean) => [
  {
    channel: "whatsapp",
    current: empty ? figures(0, 0, 0, 0, 0, 0, null) : figures(1250, 1150, 610, 50, 34, 2, null),
    previous: empty ? figures(0, 0, 0, 0, 0, 0, null) : figures(990, 900, 450, 30, 21, 1, null),
    // A provider's own code, and the send loop's: the page says words for each.
    top_failures: empty ? [] : [{ code: "lease_expired", n: 30 }, { code: "send_error", n: 15 }, { code: "131026", n: 5 }],
  },
  {
    channel: "sms",
    current: empty ? figures(0, 0, null, 0, 0, 0, 0) : figures(200, 150, null, 12, 8, 1, 4),
    previous: empty ? figures(0, 0, null, 0, 0, 0, 0) : figures(180, 140, null, 9, 6, 0, 2),
    top_failures: empty ? [] : [{ code: "dlt_rejected", n: 4 }, { code: "unknown", n: 3 }, { code: "no_contact", n: 2 }],
  },
  {
    channel: "email",
    current: empty ? figures(0, 0, null, 0, null, 0, null) : figures(0, 0, null, 0, null, 1, null),
    previous: figures(0, 0, null, 0, null, 0, null),
    top_failures: [],
  },
];

export function communicationsRpc(name: string, a: Record<string, unknown>, who: Who, now: number, empty: boolean): { status: number; data: unknown } | null {
  if (name !== "communications") return null;
  if (!aal2(who)) return REFUSED("mfa_required");
  if (!has(who, ...WIDE)) return REFUSED("not_permitted");
  const today = day(now);
  const to = typeof a.p_to === "string" && a.p_to < today ? a.p_to : today;
  const from = typeof a.p_from === "string" ? a.p_from : day(Date.parse(to) - 29 * D);
  const span = Math.round((Date.parse(to) - Date.parse(from)) / D);
  if (!(span >= 0 && span <= 365)) return REFUSED("bad_range");
  return ok({
    granted: true, now: new Date(now).toISOString(), range: { from, to, days: span + 1 }, channels: CHANNELS(empty),
    reply_time: {
      current: empty ? { answered: 0, waiting: 0, median_minutes: null } : { answered: 31, waiting: 3, median_minutes: 95 },
      previous: empty ? { answered: 0, waiting: 0, median_minutes: null } : { answered: 18, waiting: 0, median_minutes: 40 },
    },
  });
}
