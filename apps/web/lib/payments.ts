import { csvCell } from "@newage/core/leads";
import { toInputValue } from "./dates";
import type { PortalKey } from "./portal-copy";

// What the payer's pages read (api.my_payments, api.my_checkout, api.payment_receipt) and what they make of it. The database says what is due
// and who may pay; nothing here decides either. A page never calls "due", or offers to pay, money the college has or is waiting for.
export type Purpose = Extract<PortalKey, "application_fee" | "admission_fee">;

export type Due = { application_id: string; application_number: string; purpose: Purpose; amount_paise: number; due_at: string | null; code: "due" | "answer_first" | "expired"; waiting: "office" | "gateway" | null };
export type Paid = {
  id: string; application_number: string; purpose: Purpose; amount_paise: number; method: string | null;
  state: "paid" | "waived" | "checking" | "refunding" | "refunded" | "no_seat" | "no_seat_returned"; paid_at: string | null; receipt: string | null;
  /** With no_seat and no_seat_returned: the person is on the waitlist for that seat, ahead of those who did not lose one. */
  on_waitlist?: boolean;
  /** A cheaper seat: the difference that goes back, and whether the gateway has returned it. */
  part_paise?: number; part_returned?: boolean;
};
export type MyPayments = { granted: boolean; code: string; online: boolean; due: Due[]; payments: Paid[] };
export type Checkout = { granted: false; code: string } | { granted: true; state: "open" | "waiting" | "paid" | "closed" | "no_seat"; failed: boolean; order_id: string | null; amount_paise: number; purpose: Purpose; application_number: string; lead_id: string };
export type Receipt =
  | { granted: false; code: string }
  | {
      granted: true; receipt_number: string; paid_on: string; name: string; application_number: string; purpose: Purpose; method: string; amount_paise: number;
      payer: "applicant" | "guardian" | null; returned_on: string | null; tax: { percent: number; gstin: string | null; tax_paise: number; rest_paise: number } | null;
      part_returned_paise?: number; part_returned_on?: string | null;
    };

/** The office's own ways of taking a fee, which a second person checks. */
export const byOffice = (method: string | null): boolean => method === "dd" || method === "bank_transfer" || method === "waiver";

export type FeeState = "pay" | "ask" | "confirming" | "expired" | "paid" | "none" | "unknown";

/** Where the fee of one application stands, for the step that waits on it. `open`: online payment may be offered. */
export function feeState(v: MyPayments | null, a: { id: string; application_number: string | null }, purpose: Purpose, open: boolean): FeeState {
  if (!v?.granted) return "unknown";
  const due = v.due.find((d) => d.application_id === a.id && d.purpose === purpose);
  if (due) return due.waiting ? "confirming" : due.code === "expired" ? "expired" : due.code === "due" && open ? "pay" : "ask";
  const rows = v.payments.filter((p) => p.application_number === a.application_number && p.purpose === purpose);
  if (rows.some((p) => p.state === "paid" || p.state === "waived")) return "paid";
  return rows.some((p) => p.state === "checking") ? "confirming" : "none";
}

export type PaymentView = "receipt" | "waived" | "returning" | "returned" | "office" | "confirming" | "already" | "failed" | "failed_closed" | "no_seat" | "no_seat_other";

/** What the page of one payment shows: its line in the list when it has one, and for a try that was only made or refused, the checkout's answer. */
export function paymentView(checkout: { state: "open" | "waiting" | "paid" | "closed" | "no_seat"; failed: boolean }, row: Paid | undefined): PaymentView {
  if (row) {
    // It carries a receipt number, and is still not a paid fee: the money goes back.
    if (row.state === "no_seat") return "no_seat";
    if (row.receipt) return "receipt";
    if (row.state === "waived") return "waived";
    if (row.state === "refunding") return "returning";
    if (row.state === "refunded" || row.state === "no_seat_returned") return "returned";
    if (byOffice(row.method)) return "office";
    // Another try of this fee went through meanwhile: there is nothing to wait for.
    return checkout.state === "paid" ? "already" : "confirming";
  }
  if (checkout.state === "paid") return "already";
  if (checkout.state === "no_seat") return "no_seat_other";
  if (checkout.failed && checkout.state !== "waiting") return checkout.state === "open" ? "failed" : "failed_closed";
  return "confirming";
}

// ---- the staff's pages (R2-M6) -------------------------------------------------------------------------------------------------
// What api.list_payments, api.payment_summary, api.get_payment, api.payment_checks and api.fee_settings answer. The database works out who
// reads what: a team leader and a counsellor get rows with no amount, method, receipt or settlement, so a page shows only what a row holds.

export type StaffState = "paid" | "waived" | "to_check" | "confirming" | "returning" | "returned" | "failed" | "refused" | "started";
export const STAFF_STATES = ["to_check", "paid", "waived", "confirming", "returning", "returned", "failed", "refused"] as const satisfies readonly StaffState[];
export const PURPOSES = ["application_fee", "admission_fee"] as const satisfies readonly Purpose[];
export const CHANNELS = ["online", "office"] as const;
export const OFFICE_METHODS = ["dd", "bank_transfer", "waiver"] as const;

export type StaffPayment = {
  id: string; application_id: string | null; application_number: string | null; name: string; purpose: Purpose; state: StaffState; paid_at: string | null; made_at: string;
  amount_paise?: number; method?: string | null; channel?: "online" | "office"; receipt_number?: string | null; settled_at?: string | null;
};
export type Refused = { granted: false; code: string };
export type StaffList = Refused | { granted: true; code: string; total: number; rows: StaffPayment[] };
type Part = { paise: number; count: number };
export type Summary =
  | { code: "bad_input" }
  | { code?: undefined; collected_paise: number; count: number; by_purpose: Record<Purpose, Part>; returning_paise: number; returned_paise: number; to_check: number; open_gaps: number | null }
  | null;
export type Office = {
  reference: string | null; bank: string | null; received_on: string | null; note: string | null; recorded_by: string | null; recorded_at: string | null;
  checked_by: string | null; checked_at: string | null; check_note: string | null;
};
export type PaymentDetail =
  | Refused
  | {
      granted: true; code: string; payment: StaffPayment; others: StaffPayment[]; can_check: boolean; can_record: boolean;
      refund?: { status: string; amount_paise: number; requested_at: string; processed_at: string | null; reason?: "duplicate_capture" | "captured_no_seat" | "upgrade_difference"; by_hand?: boolean } | null;
      office?: Office | null; gateway?: { order_id: string | null; payment_id: string | null };
    };
export type PayerFound =
  | Refused
  | {
      granted: true; code: string; application_id: string; application_number: string; name: string;
      due: { purpose: Purpose; amount_paise: number; due_at: string | null; code: "due" | "answer_first" | "expired" | "not_due"; waiting: "office" | "gateway" | null }[];
    };
export type Gap = {
  id: string; kind: string; gateway_payment_id: string | null; payment_id: string | null; application_number: string | null; gateway_paise: number | null; our_paise: number | null;
  /** Of a seat_over gap only: the programme and year, nothing else of the cell. */
  programme?: { en: string; hi: string }; academic_year?: string;
  found_at: string; closed_at?: string; closed_how?: "matched" | "note"; closed_by?: string | null; close_note?: string | null;
};
export type Night = {
  day: string; status: "done" | "failed"; gateway_count: number | null; gateway_paise: number | null; our_count: number | null; our_paise: number | null; recovered: number; gaps: number;
};
export type Checks = Refused | { granted: true; code: string; checks: Night[]; open: Gap[]; closed: Gap[] };
export type FeeIntake = { intake_id: string; academic_year: string; opens_on: string | null; closes_on: string | null; application_fee_paise: number; admission_fee_paise: number; waiting: number };
export type FeeSettings = Refused | { granted: true; code: string; online: boolean; gst_percent: number | null; intakes: FeeIntake[] };

export type PaymentFilters = { state?: StaffState; purpose?: Purpose; channel?: "online" | "office"; from?: string; to?: string; q?: string };

const oneOf = <T extends string>(list: readonly T[], v: string | undefined): T | undefined => (list as readonly string[]).includes(v ?? "") ? (v as T) : undefined;
const realDay = (v: string | undefined): string | undefined => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.startsWith(v) ? v : undefined);

export function parsePaymentFilters(get: (k: string) => string | undefined): PaymentFilters {
  const f: PaymentFilters = {
    state: oneOf(STAFF_STATES, get("state")), purpose: oneOf(PURPOSES, get("purpose")), channel: oneOf(CHANNELS, get("channel")),
    from: realDay(get("from")), to: realDay(get("to")), q: get("q")?.trim().slice(0, 80) || undefined,
  };
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as PaymentFilters;
}

/** The list's address. A typed number never goes into it: the address only says that a search is on. */
export function paymentsHref(f: PaymentFilters, extra: Record<string, string | undefined> = {}): string {
  const { q, ...rest } = f;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...rest, searched: q ? "1" : undefined, ...extra })) if (v) p.set(k, v);
  return p.size ? `/staff/payments?${p}` : "/staff/payments";
}

/** The days the figures count (India days): those chosen, else this month so far. */
export function figureRange(f: PaymentFilters, today: string): { from: string; to: string } {
  const to = f.to ?? today;
  return { from: f.from ?? `${to.slice(0, 7)}-01`, to };
}

export const indiaDay = (at: string | Date): string => toInputValue(at).slice(0, 10);
const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The last 14 nights since the first check, newest first. One with no row did not run: a night is due from two in the morning, India time. */
export function nights(checks: Night[], now: Date): { day: string; check: Night | null }[] {
  const days = checks.map((c) => c.day).sort();
  if (days.length === 0) return [];
  const due = addDays(indiaDay(new Date(now.getTime() - 2 * 3_600_000)), -1);
  const newest = due > days.at(-1)! ? due : days.at(-1)!;
  const out: { day: string; check: Night | null }[] = [];
  for (let day = newest; day >= days[0]! && out.length < 14; day = addDays(day, -1)) out.push({ day, check: checks.find((c) => c.day === day) ?? null });
  return out;
}

export type OfficeInput = { method: string; reference: string; bank: string; received_on: string; note: string };
/** The database says no with one word for a wrong form; this finds the box it means, by the database's own rules. It decides nothing. */
export function badOfficeField(v: OfficeInput, today: string): keyof OfficeInput | null {
  if (!oneOf(OFFICE_METHODS, v.method)) return "method";
  const waiver = v.method === "waiver";
  if (!waiver) {
    const ref = v.reference.replace(/\s/g, "").toUpperCase();
    if (!/^[A-Z0-9/-]+$/.test(ref) || ref.length < 6 || ref.length > (v.method === "dd" ? 20 : 40)) return "reference";
    if ((v.method === "dd" && !v.bank.trim()) || v.bank.trim().length > 100) return "bank";
  }
  if (!realDay(v.received_on) || v.received_on > today || v.received_on < addDays(today, -365)) return "received_on";
  return v.note.trim().length > 300 || (waiver && !v.note.trim()) ? "note" : null;
}

/** Rupees as typed (commas and the sign allowed) in paise; nothing is no fee. Null for anything else, or above ten lakh. */
export function parseRupees(text: string): number | null {
  const s = text.replace(/[\s,\u20b9]/g, "");
  if (s === "") return 0;
  const paise = /^\d{1,7}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN;
  return paise >= 0 && paise <= 100_000_000 ? paise : null;
}

export type ExportPayment = {
  application_number: string | null; receipt_number: string | null; purpose: string; channel: string; method: string | null; amount_paise: number; state: string;
  paid_at: string | null; settled_at: string | null; settlement_id: string | null; gateway_payment_id: string | null; returned_paise: number | null; returned_at: string | null;
};
const EXPORT_HEAD = ["Application number", "Receipt number", "Fee", "How it came", "Method", "Amount (rupees)", "Status", "Paid on", "Settled on", "Settlement", "Payment id", "Returned (rupees)", "Returned on"];

/** The accounts file: no name, phone or email, and no cell that a spreadsheet would run. */
export function paymentsCsv(rows: readonly ExportPayment[]): string {
  const rupees = (p: number | null): string => (p === null ? "" : (p / 100).toFixed(2));
  const day = (at: string | null): string => (at ? indiaDay(at) : "");
  const lines = rows.map((r) =>
    [r.application_number, r.receipt_number, r.purpose, r.channel, r.method, rupees(r.amount_paise), r.state, day(r.paid_at), day(r.settled_at), r.settlement_id, r.gateway_payment_id,
      rupees(r.returned_paise), day(r.returned_at)].map(csvCell).join(","),
  );
  return [EXPORT_HEAD.join(","), ...lines].join("\r\n") + "\r\n";
}

/** A gap of the seat checks (R2-M9): nothing of it is compared with the payment gateway. */
export const isSeatGap = (kind: string): boolean => ["seat_over", "seat_no_payment", "payment_no_seat", "seat_twice"].includes(kind);

/** Whether the fee of a payment waiting for its check is already paid: by another payment, or as the database just answered an approval. */
export const paidElsewhere = (others: readonly Pick<StaffPayment, "state">[], error: string | undefined): boolean =>
  error === "already_paid" || others.some((o) => o.state === "paid" || o.state === "waived");
