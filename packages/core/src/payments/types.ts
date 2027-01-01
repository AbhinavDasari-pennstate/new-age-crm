// What the payment code knows of the gateway (Razorpay's public documentation). Only these keys are ever read out of an answer: everything else
// (card, vpa, email, contact, notes, bank, error text) is dropped by the client's picking functions and never stored, logged or returned.

/** Exactly what api.svc_apply_payment and api.svc_reconcile take. */
export type GatewayPayment = {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
  method: string | null;
  captured: boolean;
  amount_refunded: number;
  created_at: number;
};
export type GatewayOrder = { id: string; amount: number; status: string };
/** `receipt` is our refund row's id when we made the refund, null otherwise. */
export type GatewayRefund = { id: string; payment_id: string; amount: number; status: "pending" | "processed" | "failed"; receipt: string | null };
export type SettlementItem = { type: "payment" | "refund"; payment_ref: string; amount_paise: number; settled_at: number; settlement_id: string };
export type CheckoutFacts = { orderId: string; amountPaise: number; name: string; description: string; callbackUrl: string; cancelUrl: string };
export type Checkout = { action: string; fields: Record<string, string> };

export interface PaymentGateway {
  createOrder(amountPaise: number, receipt: string): Promise<GatewayOrder>;
  fetchPayment(id: string): Promise<GatewayPayment>;
  /** Every payment made from fromSeconds to toSeconds, both ends counted. */
  listPayments(fromSeconds: number, toSeconds: number): Promise<GatewayPayment[]>;
  refund(paymentId: string, amountPaise: number, key: string): Promise<GatewayRefund>;
  refundsOf(paymentId: string): Promise<GatewayRefund[]>;
  fetchRefund(id: string): Promise<GatewayRefund>;
  /** The settled payment and refund items of one day, "YYYY-MM-DD". */
  settlements(day: string): Promise<SettlementItem[]>;
  checkout(order: CheckoutFacts): Checkout;
  verifyWebhook(rawBody: Uint8Array, signature: string | null | undefined): boolean;
  verifyReturn(orderId: string | null | undefined, paymentId: string | null | undefined, signature: string | null | undefined): boolean;
}
