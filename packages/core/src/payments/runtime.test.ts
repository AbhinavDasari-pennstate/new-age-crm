import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PaymentsConfigError, paymentsConfigured, paymentsMode, paymentsRuntime, returnUrl } from "./runtime";

// Which gateway a process talks to, from its settings. Nothing here can reach a real one: razorpay is refused in dev and test, and the local
// stand-in is on this machine only.
const made = () => randomBytes(24).toString("hex");
const local = () => ({ PAYMENT_GATEWAY: "local", APP_ENV: "test", PAYMENT_GATEWAY_URL: "http://127.0.0.1:3190", SUPABASE_URL: "http://db.test", SUPABASE_SERVICE_ROLE_KEY: made(), SESSION_SECRET: made() });
const live = () => ({ PAYMENT_GATEWAY: "razorpay", APP_ENV: "production", SUPABASE_URL: "http://db.test", SUPABASE_SERVICE_ROLE_KEY: made(), RAZORPAY_KEY_ID: made(), RAZORPAY_KEY_SECRET: made(), RAZORPAY_WEBHOOK_SECRET: made() });

describe("the gateway setting", () => {
  it.each(["", "none", " NONE "])("'%s' is off", (v) => {
    expect(paymentsMode({ PAYMENT_GATEWAY: v, APP_ENV: "production" })).toBe("none");
    expect(paymentsRuntime({ PAYMENT_GATEWAY: v })).toBeNull();
    expect(paymentsConfigured({ PAYMENT_GATEWAY: v })).toBe(false);
  });

  it("is off when unset", () => {
    expect(paymentsRuntime({})).toBeNull();
  });

  it("local is for dev and test, on this machine", () => {
    expect(paymentsRuntime(local())?.mode).toBe("local");
    expect(paymentsRuntime({ ...local(), APP_ENV: "dev", PAYMENT_GATEWAY_URL: "http://localhost:3190/" })?.mode).toBe("local");
    for (const env of [
      { ...local(), APP_ENV: "staging" }, { ...local(), APP_ENV: "production" }, { ...local(), APP_ENV: "" },
      { ...local(), PAYMENT_GATEWAY_URL: "https://api.razorpay.com" }, { ...local(), PAYMENT_GATEWAY_URL: "http://127.0.0.1.evil.test:1" },
      { ...local(), PAYMENT_GATEWAY_URL: "http://localhost@evil.test" }, { ...local(), PAYMENT_GATEWAY_URL: "" }, { ...local(), SESSION_SECRET: "" },
    ]) {
      expect(() => paymentsRuntime(env)).toThrow(PaymentsConfigError);
      expect(paymentsConfigured(env)).toBe(false);
    }
  });

  it("razorpay is refused in dev and test, and anywhere that does not say it is staging or production", () => {
    for (const APP_ENV of ["dev", "test", "preview", "", undefined]) expect(() => paymentsRuntime({ ...live(), APP_ENV })).toThrow(PaymentsConfigError);
    expect(paymentsRuntime(live())?.mode).toBe("razorpay");
    expect(paymentsRuntime({ ...live(), APP_ENV: "staging" })?.mode).toBe("razorpay");
  });

  it("names a missing setting and never a value", () => {
    for (const name of ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
      const env = { ...live(), [name]: "  " };
      let message = "";
      try { paymentsRuntime(env); } catch (e) { message = (e as Error).message; }
      expect(message).toContain(name);
      for (const v of Object.values(env)) if (v.length > 12) expect(message).not.toContain(v);
    }
  });

  it("refuses a value it does not know", () => {
    expect(() => paymentsRuntime({ PAYMENT_GATEWAY: "stripe" })).toThrow(PaymentsConfigError);
    expect(paymentsConfigured({ PAYMENT_GATEWAY: "stripe" })).toBe(false);
  });

  it("razorpay talks to the gateway's own address only", () => {
    const rt = paymentsRuntime({ ...live(), PAYMENT_GATEWAY_URL: "http://127.0.0.1:1" })!;
    expect(rt.gateway.checkout({ orderId: "order_1", amountPaise: 1, name: "n", description: "d", callbackUrl: "c", cancelUrl: "x" }).action).toBe("https://api.razorpay.com/v1/checkout/embedded");
  });

  it("puts our payment id in the callback address, and the language when it is Hindi", () => {
    expect(returnUrl("https://apply.example/", "p1")).toBe("https://apply.example/api/v1/payments/return?payment=p1");
    expect(returnUrl("https://apply.example", "p1", "hi")).toBe("https://apply.example/api/v1/payments/return?payment=p1&lang=hi");
    expect(returnUrl("https://apply.example", "p1", "en")).toBe("https://apply.example/api/v1/payments/return?payment=p1");
  });
});
