import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { RazorpayGateway } from "./gateway";
import { localGatewaySecrets } from "./runtime";
import { startGatewayServer } from "./test-support";

// The stand-in on localhost, which the browser suite and the integration tests use: the real client talks to it, and its checkout page does what
// the real one does (pay, fail or go back, posting to the callback address with a right signature).
describe("the gateway stand-in on localhost", () => {
  it("answers the client, and its page pays and fails by sending the browser on to the callback address", async () => {
    const seed = randomBytes(8).toString("hex");
    const server = await startGatewayServer({ seed });
    try {
      const gateway = new RazorpayGateway({ baseUrl: server.url, ...localGatewaySecrets(seed) });
      const order = await gateway.createOrder(50000, "receipt1");
      const callback = "http://127.0.0.1:1/api/v1/payments/return?payment=abc";
      const checkout = gateway.checkout({ orderId: order.id, amountPaise: 50000, name: "New Age", description: "Application fee", callbackUrl: callback, cancelUrl: `${callback}&x=1` });
      const page = await fetch(checkout.action, { method: "POST", body: new URLSearchParams(checkout.fields) });
      const html = await page.text();
      expect(html).toContain("<button type=\"submit\">Pay</button>");
      expect(html).toContain("<button type=\"submit\">Fail</button>");
      expect(html).toContain("Go back");
      expect(html).not.toContain("<script");
      const forms = [...html.matchAll(/<form method="post" action="([^"]+)">(.*?)<\/form>/g)].map((m) => ({
        action: m[1]!.replaceAll("&amp;", "&"),
        fields: Object.fromEntries([...m[2]!.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((f) => [f[1]!, f[2]!.replaceAll("&quot;", "\"")])),
      }));
      const submit = (i: number) => fetch(new URL(forms[i]!.action, server.url), { method: "POST", body: new URLSearchParams(forms[i]!.fields), redirect: "manual" });
      const paid = await submit(0);
      expect(paid.status).toBe(307);
      expect(paid.headers.get("location")).toBe(callback);
      const f = forms[0]!.fields;
      expect(gateway.verifyReturn(f.razorpay_order_id!, f.razorpay_payment_id!, f.razorpay_signature!)).toBe(true);
      expect((await gateway.fetchPayment(f.razorpay_payment_id!)).status).toBe("captured");
      expect((await submit(1)).status).toBe(307);
      expect(Object.keys(forms[1]!.fields)).not.toContain("razorpay_signature");
    } finally {
      await server.close();
    }
  });
});
