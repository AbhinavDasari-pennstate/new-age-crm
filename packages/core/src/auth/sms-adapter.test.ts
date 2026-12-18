import { describe, expect, it } from "vitest";
import { FakeSmsGateway } from "./fakes";
import { OtpSmsSender } from "./sms-adapter";

const TEMPLATE = "{#var#} is your New Age verification code. Do not share it with anyone.";
const gatewayWith = (id: string, text = TEMPLATE) => new FakeSmsGateway({ registered: { [id]: text } });
const sender = (gateway: FakeSmsGateway, templateId: string, templateText = TEMPLATE) =>
  new OtpSmsSender({ gateway, senderId: "NWAGEC", templateId, templateText });

describe("OTP sends only with the DLT-registered template id", () => {
  it("sends the registered text, with the code in the variable, under the registered template id", async () => {
    const gw = gatewayWith("1107160000000000001");
    await sender(gw, "1107160000000000001").sendOtp("+919876543210", "482913");
    expect(gw.delivered).toEqual([
      { to: "+919876543210", senderId: "NWAGEC", templateId: "1107160000000000001", text: "482913 is your New Age verification code. Do not share it with anyone." },
    ]);
  });

  it("refuses to be built without a template id or text, and calls the gateway never", () => {
    const gw = gatewayWith("1107160000000000001");
    expect(() => sender(gw, "")).toThrow(/DLT template id/);
    expect(() => sender(gw, "  ")).toThrow(/DLT template id/);
    expect(() => sender(gw, "1107160000000000001", "")).toThrow(/template text/);
    expect(() => sender(gw, "1107160000000000001", "no placeholder here")).toThrow(/one \{#var#\}/);
    expect(() => sender(gw, "1107160000000000001", "{#var#} and {#var#}")).toThrow(/one \{#var#\}/);
    expect(gw.attempts).toBe(0);
  });

  it("is refused by the operator when the template id is not the registered one, and says so", async () => {
    const gw = gatewayWith("1107160000000000001");
    await expect(sender(gw, "1107160000000009999").sendOtp("+919876543210", "482913")).rejects.toThrow(/template not registered/);
    expect(gw.delivered).toEqual([]);
  });

  it("is refused by the operator when the text drifts from the registered template", async () => {
    const gw = gatewayWith("1107160000000000001", "Your code is {#var#}.");
    await expect(sender(gw, "1107160000000000001").sendOtp("+919876543210", "482913")).rejects.toThrow(/text does not match/);
    expect(gw.delivered).toEqual([]);
  });

  it("sends only a numeric code to an Indian mobile number", async () => {
    const gw = gatewayWith("1107160000000000001");
    const s = sender(gw, "1107160000000000001");
    await expect(s.sendOtp("+919876543210", "48 2913")).rejects.toThrow(/code/);
    await expect(s.sendOtp("+919876543210", "{#var#}")).rejects.toThrow(/code/);
    await expect(s.sendOtp("98765", "482913")).rejects.toThrow(/number/);
    await expect(s.sendOtp("+14155550100", "482913")).rejects.toThrow(/number/);
    expect(gw.attempts).toBe(0);
  });
});
