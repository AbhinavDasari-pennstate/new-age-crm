// The payment functions of R2-M6 for the end-to-end run, answering as the SQL does (20270101100200_payments_collect.sql and the receipt of
// 20270101120000_payments_office.sql): the same answers, the same codes, the same order of checks. Only what the payer's side reaches: the
// events, refunds, office entry and nightly check are the worker's and the staff's. The pgTAP tests prove the real ones.
import { randomUUID } from "node:crypto";
import type { Due, MyPayments, Paid, Purpose } from "../../lib/payments";

export type FakeApp = { id: string; leadId: string; status: string; number: string | null; feeCharged?: boolean; dates?: { fee_paid_at?: string | null } };
export type PaymentRow = {
  id: string; appId: string; payer: "applicant" | "guardian"; purpose: Purpose; amount: number; channel: "online" | "office"; method: string | null;
  status: "created" | "authorized" | "failed" | "captured" | "duplicate" | "refunded";
  orderId: string | null; ref: string | null; receipt: string | null; capturedAt: string | null; updatedAt: string;
};
export type Offer = { amount: number; status: "issued" | "accepted"; expiresAt: string };
export type PaymentsState = { on: boolean; rows: PaymentRow[]; offers: Record<string, Offer>; receipts: number };
export const freshPayments = (): PaymentsState => ({ on: false, rows: [], offers: {}, receipts: 0 });

export type PaymentsEnv = {
  p: PaymentsState;
  apps: FakeApp[];
  /** What a linked parent may see, as a spec seeded it for api.linked_profile: the same facts, as the same tables give them. */
  linked: Record<string, { fees_due: unknown[]; payments: unknown[] }>;
  mayPay: (leadId: string) => "applicant" | "guardian" | null;
  consented: (leadId: string) => boolean;
  name: (leadId: string) => string;
};

const FEE = 100_000;
const SETTLED = ["captured"];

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
  r.status === "captured" ? (r.method === "waiver" ? "waived" : "paid") : r.status === "duplicate" ? "refunding" : r.status === "refunded" ? "refunded" : "checking";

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
    .filter((r) => apps.some((a) => a.id === r.appId) && (["authorized", "captured", "duplicate", "refunded"].includes(r.status) || (r.channel === "office" && r.status === "created")))
    .map((r) => ({ id: r.id, application_number: apps.find((a) => a.id === r.appId)!.number ?? "", purpose: r.purpose, amount_paise: r.amount, method: r.method, state: stateOf(r), paid_at: r.capturedAt, receipt: r.receipt }))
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
  const paid = ["captured", "duplicate"].includes(p.status) || e.p.rows.some((r) => r.appId === a.id && r.purpose === p.purpose && SETTLED.includes(r.status));
  const state = paid ? "paid" : waiting(e, a.id, p.purpose) ? "waiting"
    : e.p.on && p.channel === "online" && ["created", "authorized", "failed"].includes(p.status) && d.code === "due" && d.amount === p.amount && e.consented(a.leadId) ? "open" : "closed";
  return { granted: true, code: "ok", state, failed: p.status === "failed", order_id: p.orderId, amount_paise: p.amount, purpose: p.purpose, application_number: a.number, lead_id: a.leadId };
}

function receipt(e: PaymentsEnv, paymentId: string): unknown {
  const p = e.p.rows.find((r) => r.id === paymentId);
  const a = e.apps.find((x) => x.id === p?.appId);
  if (!p || !a || !e.mayPay(a.leadId)) return { granted: false, code: "no_access" };
  if (!p.receipt) return { granted: false, code: "no_receipt" };
  return {
    granted: true, code: "ok", receipt_number: p.receipt, paid_on: new Date(Date.parse(p.capturedAt!) + 330 * 60_000).toISOString().slice(0, 10), name: e.name(a.leadId),
    application_number: a.number, purpose: p.purpose, method: p.method, amount_paise: p.amount, payer: p.channel === "online" ? p.payer : null, returned_on: null, tax: null,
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
    default:
      return undefined;
  }
}

type GatewayNews = { id: string; order_id: string; amount: number; status: "created" | "authorized" | "captured" | "refunded" | "failed"; method: string | null };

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
  const status = news.status === "refunded" ? "captured" : news.status;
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
