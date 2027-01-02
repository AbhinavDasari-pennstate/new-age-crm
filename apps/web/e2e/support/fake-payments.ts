// The payment functions of R2-M6 for the end-to-end run, answering as the SQL does (20270101300200_payments_collect.sql and the receipt of
// 20270101320000_payments_office.sql): the same answers, the same codes, the same order of checks. Only what the payer's side reaches: the
// events, refunds, office entry and nightly check are the worker's and the staff's. The pgTAP tests prove the real ones.
import { randomUUID } from "node:crypto";
import type { Due, Gap, MyPayments, Night, Paid, Purpose, StaffPayment, StaffState } from "../../lib/payments";

export type FakeApp = { id: string; leadId: string; status: string; number: string | null; feeCharged?: boolean; closed?: boolean; dates?: { fee_paid_at?: string | null } };
export type PaymentRow = {
  id: string; appId: string; payer: "applicant" | "guardian"; purpose: Purpose; amount: number; channel: "online" | "office"; method: string | null;
  status: "created" | "authorized" | "failed" | "captured" | "captured_no_seat" | "duplicate" | "refunded";
  /** R2-M9: on the waitlist for the seat it lost (given on a refunded row, the refund is for that); a cheaper seat's difference going back; an office payment whose seat is gone by the time it is checked; the balance of a dearer seat, which is for another offer than the first payment. */
  onWaitlist?: boolean; part?: { paise: number; returned: boolean }; seatGone?: boolean; balance?: boolean;
  orderId: string | null; ref: string | null; receipt: string | null; capturedAt: string | null; updatedAt: string;
  // The office's facts, for a row it recorded.
  office?: { reference: string | null; bank: string | null; receivedOn: string; note: string | null; recordedBy: string; checkedBy?: string; checkedAt?: string; checkNote?: string | null };
};
export type Offer = { amount: number; status: "issued" | "accepted"; expiresAt: string };
export type PaymentsState = {
  on: boolean; rows: PaymentRow[]; offers: Record<string, Offer>; receipts: number;
  fees: Record<string, { application: number; admission: number }>; names: Record<string, string>; nights: Night[]; gaps: Gap[];
};
export const freshPayments = (): PaymentsState => ({ on: false, rows: [], offers: {}, receipts: 0, fees: {}, names: {}, nights: [], gaps: [] });

export type PaymentsEnv = {
  p: PaymentsState;
  apps: FakeApp[];
  /** What a linked parent may see, as a spec seeded it for api.linked_profile: the same facts, as the same tables give them. */
  linked: Record<string, { fees_due: unknown[]; payments: unknown[] }>;
  mayPay: (leadId: string) => "applicant" | "guardian" | null;
  consented: (leadId: string) => boolean;
  name: (leadId: string) => string;
  /** The member of staff asking, if one is, and the intakes of the college. */
  staff: { id: string; roles: string[]; aal: string } | null;
  staffName: (id: string) => string;
  intakes: { id: string; academic_year: string; opens_on: string | null; closes_on: string | null }[];
};

const FEE = 100_000;
const SETTLED = ["captured", "captured_no_seat"];

function feeDue(e: PaymentsEnv, a: FakeApp, purpose: string): { amount: number; dueAt: string | null; code: "due" | "not_due" | "answer_first" | "expired" } {
  const settled = e.p.rows.some((r) => r.appId === a.id && r.purpose === purpose && SETTLED.includes(r.status));
  if (purpose === "application_fee") {
    const amount = a.feeCharged ? FEE : 0;
    return { amount, dueAt: null, code: a.status === "submitted" && amount > 0 && !settled ? "due" : "not_due" };
  }
  const o = purpose === "admission_fee" && !["withdrawn", "rejected"].includes(a.status) ? e.p.offers[a.id] : undefined;
  if (!o || o.amount <= 0) return { amount: 0, dueAt: null, code: "not_due" };
  return { amount: o.amount, dueAt: o.expiresAt, code: settled ? "not_due" : Date.parse(o.expiresAt) <= Date.now() ? "expired" : o.status === "issued" ? "answer_first" : "due" };
}

const waiting = (e: PaymentsEnv, appId: string, purpose: string): "office" | "gateway" | null => {
  const rows = e.p.rows.filter((r) => r.appId === appId && r.purpose === purpose);
  if (rows.some((r) => r.channel === "office" && r.status === "created")) return "office";
  return rows.some((r) => r.channel === "online" && r.status === "authorized" && Date.parse(r.updatedAt) > Date.now() - 3 * 86_400_000) ? "gateway" : null;
};

const stateOf = (r: PaymentRow): Paid["state"] =>
  r.status === "captured" ? (r.method === "waiver" ? "waived" : "paid") : r.status === "captured_no_seat" ? "no_seat" : r.status === "duplicate" ? "refunding" : r.status === "refunded" ? (r.onWaitlist === undefined ? "refunded" : "no_seat_returned") : "checking";

function myPayments(e: PaymentsEnv, leadId: string): MyPayments | { granted: false; code: string } {
  if (!e.mayPay(leadId)) return { granted: false, code: "no_access" };
  const apps = e.apps.filter((a) => a.leadId === leadId);
  const seeded = e.linked[leadId];
  const due: Due[] = apps.flatMap((a) =>
    (["application_fee", "admission_fee"] as const).flatMap((purpose) => {
      const d = feeDue(e, a, purpose);
      return d.code === "not_due" ? [] : [{ application_id: a.id, application_number: a.number ?? "", purpose, amount_paise: d.amount, due_at: d.dueAt, code: d.code, waiting: waiting(e, a.id, purpose) }];
    }),
  );
  const payments: Paid[] = e.p.rows
    .filter((r) => apps.some((a) => a.id === r.appId) && (["authorized", "captured", "captured_no_seat", "duplicate", "refunded"].includes(r.status) || (r.channel === "office" && r.status === "created")))
    .map((r) => ({ id: r.id, application_number: apps.find((a) => a.id === r.appId)!.number ?? "", purpose: r.purpose, amount_paise: r.amount, method: r.method, state: stateOf(r), paid_at: r.capturedAt, receipt: r.receipt,
      ...(r.status === "captured_no_seat" || r.onWaitlist !== undefined ? { on_waitlist: !!r.onWaitlist } : {}), ...(r.part ? { part_paise: r.part.paise, part_returned: r.part.returned } : {}) }))
    .sort((x, y) => (y.paid_at ?? "9").localeCompare(x.paid_at ?? "9"));
  for (const f of (seeded?.fees_due ?? []) as { purpose: Purpose; amount_paise: number; due_at: string | null }[]) {
    due.push({ application_id: "00000000-0000-4000-8000-0000000000f0", application_number: "NA-A27-000900", ...f, code: "due", waiting: null });
  }
  for (const f of (seeded?.payments ?? []) as { purpose: Purpose; amount_paise: number; status: "captured" | "refunded"; paid_at: string | null }[]) {
    payments.push({ id: randomUUID(), application_number: "NA-A27-000900", purpose: f.purpose, amount_paise: f.amount_paise, method: "upi", state: f.status === "captured" ? "paid" : "refunded", paid_at: f.paid_at, receipt: null });
  }
  return { granted: true, code: "ok", online: e.p.on, due, payments };
}

function startPayment(e: PaymentsEnv, applicationId: string, purpose: string): unknown {
  const a = e.apps.find((x) => x.id === applicationId);
  const payer = a ? e.mayPay(a.leadId) : null;
  const no = (status: string) => ({ status, payment_id: null, amount_paise: null, order_id: null });
  if (!a || !payer) return no("no_access");
  if (!e.p.on) return no("off");
  const d = feeDue(e, a, purpose);
  if (d.code !== "due") return no(d.code);
  if (!e.consented(a.leadId)) return no("consent_needed");
  if (waiting(e, a.id, purpose)) return no("waiting");
  let row = e.p.rows.find((r) => r.appId === a.id && r.purpose === purpose && r.channel === "online" && ["created", "authorized", "failed"].includes(r.status) && r.amount === d.amount);
  if (!row) {
    row = { id: randomUUID(), appId: a.id, payer, purpose: purpose as Purpose, amount: d.amount, channel: "online", method: null, status: "created", orderId: null, ref: null, receipt: null, capturedAt: null, updatedAt: new Date().toISOString() };
    e.p.rows.push(row);
  }
  row.payer = payer;
  return { status: "ready", payment_id: row.id, amount_paise: row.amount, order_id: row.orderId };
}

function myCheckout(e: PaymentsEnv, paymentId: string): unknown {
  const p = e.p.rows.find((r) => r.id === paymentId);
  const a = e.apps.find((x) => x.id === p?.appId);
  if (!p || !a || !e.mayPay(a.leadId)) return { granted: false, code: "no_access" };
  const d = feeDue(e, a, p.purpose);
  const paid = ["captured", "duplicate"].includes(p.status) || e.p.rows.some((r) => r.appId === a.id && r.purpose === p.purpose && r.status === "captured");
  const noSeat = p.status === "captured_no_seat" || (!paid && e.p.rows.some((r) => r.appId === a.id && r.purpose === p.purpose && r.status === "captured_no_seat"));
  const state = noSeat ? "no_seat" : paid ? "paid" : waiting(e, a.id, p.purpose) ? "waiting"
    : e.p.on && p.channel === "online" && ["created", "authorized", "failed"].includes(p.status) && d.code === "due" && d.amount === p.amount && e.consented(a.leadId) ? "open" : "closed";
  return { granted: true, code: "ok", state, failed: p.status === "failed", order_id: p.orderId, amount_paise: p.amount, purpose: p.purpose, application_number: a.number, lead_id: a.leadId };
}

function receipt(e: PaymentsEnv, paymentId: string): unknown {
  const p = e.p.rows.find((r) => r.id === paymentId);
  const a = e.apps.find((x) => x.id === p?.appId);
  if (!p || !a || !(e.mayPay(a.leadId) || (e.staff && isFull(e.staff.roles)))) return { granted: false, code: "no_access" };
  if (!p.receipt) return { granted: false, code: "no_receipt" };
  return {
    granted: true, code: "ok", receipt_number: p.receipt, paid_on: new Date(Date.parse(p.capturedAt!) + 330 * 60_000).toISOString().slice(0, 10), name: e.name(a.leadId),
    application_number: a.number, purpose: p.purpose, method: p.method, amount_paise: p.amount, payer: p.channel === "online" ? p.payer : null, returned_on: null, tax: null,
    ...(p.part?.returned ? { part_returned_paise: p.part.paise, part_returned_on: new Date(Date.parse(p.capturedAt!) + 330 * 60_000).toISOString().slice(0, 10) } : {}),
  };
}

export function paymentsRpc(e: PaymentsEnv, name: string, args: Record<string, unknown>): unknown {
  switch (name) {
    case "my_payments":
      return myPayments(e, String(args.p_lead_id));
    case "start_payment":
      return startPayment(e, String(args.p_application_id), String(args.p_purpose));
    case "my_checkout":
      return myCheckout(e, String(args.p_payment_id));
    case "payment_receipt":
      return receipt(e, String(args.p_id));
    case "payment_attention":
      return attention(e);
    default:
      return staffRpc(e, name, args);
  }
}

// --- the staff's functions (20270101320100): who reads what, and the same codes in the same order ---

const isWide = (roles: string[]): boolean => roles.some((r) => r === "DIR" || r === "ACC");
const isFull = (roles: string[]): boolean => isWide(roles) || roles.includes("MOF");
const isCut = (roles: string[]): boolean => !isFull(roles) && roles.some((r) => r === "TL" || r === "CNS");
const indiaDay = (at: string): string => new Date(Date.parse(at) + 330 * 60_000).toISOString().slice(0, 10);

const staffState = (r: PaymentRow): StaffState =>
  r.status === "captured" ? (r.method === "waiver" ? "waived" : "paid")
    : r.status === "created" ? (r.channel === "office" ? "to_check" : "started")
    : r.status === "authorized" ? "confirming" : r.status === "duplicate" || r.status === "captured_no_seat" ? "returning" : r.status === "refunded" ? "returned" : r.channel === "office" ? "refused" : "failed";

function shaped(e: PaymentsEnv, r: PaymentRow, full: boolean): StaffPayment {
  const a = e.apps.find((x) => x.id === r.appId)!;
  const state = staffState(r);
  const base = { id: r.id, application_id: a.id, application_number: a.number, name: e.name(a.leadId), purpose: r.purpose, state: !full && state === "waived" ? "paid" : state, paid_at: r.capturedAt, made_at: r.updatedAt };
  const out = full ? { ...base, amount_paise: r.amount, method: r.method, channel: r.channel, receipt_number: r.receipt, settled_at: null } : base;
  return a.closed ? { ...out, application_id: null, application_number: null, name: "" } : out;
}

/** What goes back of a payment and why, as api.get_payment gives the refund. Office money is queued and stays so: nothing sends it. */
function refundOf(r: PaymentRow) {
  const reason = r.status === "duplicate" ? "duplicate_capture" : r.status === "captured_no_seat" ? "captured_no_seat" : r.part ? "upgrade_difference" : null;
  if (!reason) return null;
  const done = !!r.part?.returned;
  return { status: done ? "processed" : "queued", amount_paise: r.part?.paise ?? r.amount, requested_at: r.updatedAt, processed_at: done ? r.updatedAt : null, reason, by_hand: r.channel === "office" };
}

/** A closed record is in no answer, except money waiting for its check, for who reads every row. */
function visible(e: PaymentsEnv, r: PaymentRow, roles: string[]): boolean {
  return !e.apps.find((x) => x.id === r.appId)!.closed || (isWide(roles) && staffState(r) === "to_check" && r.method !== "waiver");
}

function attention(e: PaymentsEnv): number {
  const s = e.staff;
  if (!s || s.aal !== "aal2" || !isWide(s.roles)) return 0;
  return e.p.gaps.filter((g) => !g.closed_at).length + e.p.rows.filter((r) => staffState(r) === "to_check" && r.office?.recordedBy !== s.id).length;
}

function issueReceipt(e: PaymentsEnv, r: PaymentRow): void {
  const a = e.apps.find((x) => x.id === r.appId)!;
  const now = new Date().toISOString();
  Object.assign(r, { status: "captured", capturedAt: now, updatedAt: now, receipt: r.method === "waiver" ? null : `NA-R27-${String(++e.p.receipts).padStart(6, "0")}` });
  if (r.purpose === "application_fee" && a.status === "submitted") {
    a.status = "fee_paid";
    a.dates = { ...a.dates, fee_paid_at: now };
  }
}

function staffRpc(e: PaymentsEnv, name: string, args: Record<string, unknown>): unknown {
  const NAMES = ["list_payments", "get_payment", "find_payer", "record_office_payment", "check_office_payment", "payment_summary", "export_payments", "payment_checks", "close_payment_gap", "fee_settings", "save_intake_fees"];
  if (!NAMES.includes(name)) return undefined;
  const s = e.staff;
  const roles = s?.roles ?? [];
  const no = (code: string) => ({ granted: false, code });
  const mfa = s?.aal === "aal2";
  const full = isFull(roles);
  switch (name) {
    case "list_payments": {
      if (!full && !isCut(roles)) return no("no_access");
      if (!mfa) return no("mfa_required");
      const f = args.p_filters as { state?: string; purpose?: string; channel?: string; from?: string; to?: string; q?: string };
      const q = f.q?.toUpperCase();
      if (!full && (f.channel || f.state === "waived" || q?.startsWith("NA-R"))) return no("bad_filter");
      const rows = e.p.rows
        .filter((r) => visible(e, r, roles))
        .map((r) => ({ r, out: shaped(e, r, full) }))
        .filter(({ r, out }) => (f.state ? out.state === f.state : out.state !== "started") && (!f.purpose || r.purpose === f.purpose) && (!f.channel || r.channel === f.channel)
          && (!f.from || indiaDay(r.capturedAt ?? r.updatedAt) >= f.from) && (!f.to || indiaDay(r.capturedAt ?? r.updatedAt) <= f.to)
          && (!q || out.application_number === q || (full && r.receipt === q)))
        .map(({ out }) => out)
        .sort((x, y) => (y.paid_at ?? y.made_at).localeCompare(x.paid_at ?? x.made_at));
      const offset = Number(args.p_offset);
      return { granted: true, code: "ok", total: rows.length, rows: rows.slice(offset, offset + Number(args.p_limit)) };
    }
    case "get_payment": {
      if (!full && !isCut(roles)) return no("no_access");
      if (!mfa) return no("mfa_required");
      const r = e.p.rows.find((x) => x.id === args.p_id);
      if (!r || !visible(e, r, roles)) return no("no_access");
      const a = e.apps.find((x) => x.id === r.appId)!;
      const o = r.office;
      const d = feeDue(e, a, r.purpose);
      const canRecord = !a.closed && roles.includes("ACC") && (d.code === "due" || d.code === "answer_first") && waiting(e, a.id, r.purpose) !== "office";
      const others = e.p.rows.filter((x) => !a.closed && x !== r && x.appId === r.appId && x.purpose === r.purpose && staffState(x) !== "started").map((x) => shaped(e, x, full));
      const base = { granted: true, code: "ok", payment: shaped(e, r, full), others, can_check: isWide(roles) && staffState(r) === "to_check" && o?.recordedBy !== s!.id, can_record: canRecord };
      if (!full) return base;
      return {
        ...base, refund: refundOf(r),
        office: o ? { reference: o.reference, bank: o.bank, received_on: o.receivedOn, ...(a.closed ? {} : { note: o.note }), recorded_by: e.staffName(o.recordedBy), recorded_at: r.updatedAt, checked_by: o.checkedBy ? e.staffName(o.checkedBy) : null, checked_at: o.checkedAt ?? null, check_note: o.checkNote ?? null } : null,
        ...(isWide(roles) ? { gateway: { order_id: r.orderId, payment_id: r.ref } } : {}),
      };
    }
    case "find_payer": {
      if (!roles.includes("ACC")) return no("no_access");
      if (!mfa) return no("mfa_required");
      const a = e.apps.find((x) => x.number === String(args.p_application_number).trim().toUpperCase());
      if (!a) return no("not_found");
      const due = (["admission_fee", "application_fee"] as const).flatMap((purpose) => {
        const d = feeDue(e, a, purpose);
        const w = waiting(e, a.id, purpose);
        return d.code === "not_due" && !w ? [] : [{ purpose, amount_paise: d.amount, due_at: d.dueAt, code: d.code, waiting: w }];
      });
      return { granted: true, code: "ok", application_id: a.id, application_number: a.number, name: e.name(a.leadId), due };
    }
    case "record_office_payment": {
      const answer = (status: string, id: string | null = null) => ({ status, payment_id: id });
      if (!roles.includes("ACC")) return answer("no_access");
      if (!mfa) return answer("mfa_required");
      const a = e.apps.find((x) => x.id === args.p_application_id);
      if (!a) return answer("no_access");
      const method = String(args.p_method);
      if (!["dd", "bank_transfer", "waiver"].includes(method)) return answer("bad_input");
      const purpose = args.p_purpose as Purpose;
      const d = feeDue(e, a, purpose);
      if (d.code !== "due" && d.code !== "answer_first") return answer(d.code);
      const day = args.p_received_on as string | null;
      const note = String(args.p_note ?? "").trim();
      if (!day || day > indiaDay(new Date().toISOString()) || note.length > 300 || (method === "waiver" && !note)) return answer("bad_input");
      const ref = method === "waiver" ? null : String(args.p_reference ?? "").replace(/\s/g, "").toUpperCase();
      const bank = method === "waiver" ? null : String(args.p_bank ?? "").trim() || null;
      if (ref !== null && (!/^[A-Z0-9/-]+$/.test(ref) || ref.length < 6 || ref.length > (method === "dd" ? 20 : 40) || (method === "dd" && !bank))) return answer("bad_input");
      if (/\d{4} ?\d{4} ?\d{4}/.test(`${note} ${bank ?? ""}`)) return answer("aadhaar");
      if (waiting(e, a.id, purpose) === "office") return answer("already_waiting");
      if (ref && e.p.rows.some((r) => r.office?.reference === ref && r.status !== "failed")) return answer("reference_used");
      const row: PaymentRow = {
        id: randomUUID(), appId: a.id, payer: "applicant", purpose, amount: method === "waiver" ? 0 : d.amount, channel: "office", method, status: "created", orderId: null, ref: null, receipt: null,
        capturedAt: null, updatedAt: new Date().toISOString(), office: { reference: ref, bank, receivedOn: day, note: note || null, recordedBy: s!.id },
      };
      e.p.rows.push(row);
      return answer("recorded", row.id);
    }
    case "check_office_payment": {
      if (!isWide(roles)) return { status: "no_access" };
      if (!mfa) return { status: "mfa_required" };
      const r = e.p.rows.find((x) => x.id === args.p_payment_id);
      if (r && !visible(e, r, roles)) return { status: "no_access" };
      if (!r || staffState(r) !== "to_check") return { status: "not_waiting" };
      if (r.office!.recordedBy === s!.id) return { status: "own" };
      const note = String(args.p_note ?? "").trim();
      if (note.length > 300 || (args.p_ok !== true && note.length < 3)) return { status: "bad_input" };
      if (args.p_ok === true && e.p.rows.some((x) => x !== r && x.appId === r.appId && x.purpose === r.purpose && x.balance === r.balance && SETTLED.includes(x.status))) return { status: "already_paid" };
      Object.assign(r.office!, { checkedBy: s!.id, checkedAt: new Date().toISOString(), checkNote: note || null });
      if (args.p_ok !== true) {
        Object.assign(r, { status: "failed" });
        return { status: "refused" };
      }
      issueReceipt(e, r);
      if (r.seatGone) {
        Object.assign(r, { status: "captured_no_seat" });
        return { status: "no_seat" };
      }
      return { status: "approved" };
    }
    case "payment_summary": {
      if (!(isWide(roles) || roles.includes("LDR")) || !mfa) return null;
      const from = String(args.p_from);
      const to = String(args.p_to);
      if (from > to || Date.parse(to) - Date.parse(from) > 365 * 86_400_000) return { code: "bad_input" };
      const taken = e.p.rows.filter((r) => r.status === "captured" && r.method !== "waiver" && indiaDay(r.capturedAt!) >= from && indiaDay(r.capturedAt!) <= to);
      const part = (rows: PaymentRow[]) => ({ paise: rows.reduce((n, r) => n + r.amount, 0), count: rows.length });
      return {
        collected_paise: part(taken).paise, count: taken.length,
        by_purpose: { application_fee: part(taken.filter((r) => r.purpose === "application_fee")), admission_fee: part(taken.filter((r) => r.purpose === "admission_fee")) },
        by_channel: { online: part(taken.filter((r) => r.channel === "online")), office: part(taken.filter((r) => r.channel === "office")) },
        returning_paise: part(e.p.rows.filter((r) => r.status === "duplicate" || r.status === "captured_no_seat")).paise, returned_paise: part(e.p.rows.filter((r) => r.status === "refunded")).paise,
        to_check: e.p.rows.filter((r) => staffState(r) === "to_check").length, open_gaps: isWide(roles) ? e.p.gaps.filter((g) => !g.closed_at).length : null,
      };
    }
    case "export_payments": {
      if (!isWide(roles)) return no("no_access");
      if (!mfa) return no("mfa_required");
      const rows = e.p.rows
        .filter((r) => staffState(r) !== "started" && indiaDay(r.capturedAt ?? r.updatedAt) >= String(args.p_from) && indiaDay(r.capturedAt ?? r.updatedAt) <= String(args.p_to))
        .map((r) => ({
          application_number: e.apps.find((a) => a.id === r.appId)!.number, receipt_number: r.receipt, purpose: r.purpose, channel: r.channel, method: r.method, amount_paise: r.amount,
          state: staffState(r), paid_at: r.capturedAt, settled_at: null, settlement_id: null, gateway_payment_id: r.ref,
          returned_paise: r.part?.returned ? r.part.paise : null, returned_at: r.part?.returned ? r.updatedAt : null,
        }));
      return { granted: true, code: "ok", rows, cut: false };
    }
    case "payment_checks": {
      if (!isWide(roles)) return no("no_access");
      if (!mfa) return no("mfa_required");
      return { granted: true, code: "ok", checks: [...e.p.nights].sort((a, b) => b.day.localeCompare(a.day)), open: e.p.gaps.filter((g) => !g.closed_at), closed: e.p.gaps.filter((g) => g.closed_at) };
    }
    case "close_payment_gap": {
      if (!isWide(roles)) return { status: "no_access" };
      if (!mfa) return { status: "mfa_required" };
      const g = e.p.gaps.find((x) => x.id === args.p_id);
      if (!g) return { status: "not_found" };
      if (g.closed_at) return { status: "already_closed" };
      const note = String(args.p_note ?? "").trim();
      if (note.length < 3 || note.length > 200) return { status: "bad_input" };
      Object.assign(g, { closed_at: new Date().toISOString(), closed_how: "note", closed_by: e.staffName(s!.id), close_note: note });
      return { status: "closed" };
    }
    case "fee_settings": {
      if (!roles.includes("ADM")) return no("no_access");
      if (!mfa) return no("mfa_required");
      return {
        granted: true, code: "ok", online: e.p.on, gst_percent: null,
        intakes: e.intakes.map((i) => {
          const f = e.p.fees[i.id] ?? { application: FEE, admission: 0 };
          const waits = e.apps.filter((a) => a.status === "submitted" && a.feeCharged && !e.p.rows.some((r) => r.appId === a.id && r.status === "captured")).length;
          return { intake_id: i.id, academic_year: i.academic_year, opens_on: i.opens_on, closes_on: i.closes_on, application_fee_paise: f.application, admission_fee_paise: f.admission, waiting: f.application ? waits : 0 };
        }),
      };
    }
    case "save_intake_fees": {
      if (!roles.includes("ADM")) return { status: "no_access", moved: 0 };
      if (!mfa) return { status: "mfa_required", moved: 0 };
      const application = Number(args.p_application_paise);
      e.p.fees[String(args.p_intake_id)] = { application, admission: Number(args.p_admission_paise) };
      let moved = 0;
      for (const a of e.apps) {
        a.feeCharged = application > 0;
        if (application === 0 && a.status === "submitted") {
          a.status = "under_scrutiny";
          moved += 1;
        }
      }
      return { status: "saved", moved };
    }
  }
  return undefined;
}

type GatewayNews = { id: string; order_id: string; amount: number; status: "created" | "authorized" | "captured" | "refunded" | "failed"; captured?: boolean; method: string | null };

/** api.svc_attach_order and api.svc_apply_payment, which the app calls with the service key. */
export function paymentsService(e: PaymentsEnv, name: string, args: Record<string, unknown>): unknown {
  if (name === "svc_attach_order") {
    const row = e.p.rows.find((r) => r.id === args.p_payment_id);
    if (row) row.orderId ??= String(args.p_order_id);
    return { order_id: row?.orderId ?? null };
  }
  if (name !== "svc_apply_payment") return undefined;
  const news = args.p_payment as GatewayNews;
  const ofOrder = e.p.rows.filter((r) => r.orderId === news.order_id && r.channel === "online");
  if (ofOrder.length === 0) return { status: "unknown_order", payment_id: null };
  let row = ofOrder.find((r) => r.ref === news.id) ?? ofOrder.find((r) => r.ref === null);
  const base = row ?? ofOrder.at(-1)!;
  if (news.amount !== base.amount) return { status: "wrong_amount", payment_id: base.id };
  if (!row) {
    row = { ...base, id: randomUUID(), status: "created", receipt: null, capturedAt: null, method: null };
    e.p.rows.push(row);
  }
  row.ref = news.id;
  const status = news.status === "refunded" ? (news.captured ? "captured" : "failed") : news.status;
  const order = ["created", "authorized", "failed"];
  if (["captured", "duplicate", "refunded"].includes(row.status)) return { status: "unchanged", payment_id: row.id };
  if (status !== "captured") {
    if (order.indexOf(status) <= order.indexOf(row.status)) return { status: "unchanged", payment_id: row.id };
    Object.assign(row, { status, method: news.method, updatedAt: new Date().toISOString() });
    return { status, payment_id: row.id };
  }
  const now = new Date().toISOString();
  const other = e.p.rows.some((r) => r !== row && r.appId === row.appId && r.purpose === row.purpose && SETTLED.includes(r.status));
  Object.assign(row, { status: other ? "duplicate" : "captured", method: news.method, capturedAt: now, updatedAt: now });
  if (other) return { status: "duplicate", payment_id: row.id };
  row.receipt = `NA-R27-${String(++e.p.receipts).padStart(6, "0")}`;
  const app = e.apps.find((a) => a.id === row.appId);
  if (row.purpose === "application_fee" && app?.status === "submitted") {
    app.status = "fee_paid";
    app.dates = { ...app.dates, fee_paid_at: now };
  }
  return { status: "captured", payment_id: row.id };
}
