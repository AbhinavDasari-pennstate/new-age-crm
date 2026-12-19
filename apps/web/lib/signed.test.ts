import { describe, expect, it } from "vitest";
import { maskIdentifier, openValue, sealValue } from "./signed";

const S = "a-secret-for-signed-values-0123456789";

describe("sealValue and openValue", () => {
  it("round-trips before it expires and not after", () => {
    const sealed = sealValue({ channel: "sms", identifier: "+919876543210" }, S, "otp", 1000);
    expect(openValue(sealed, S, "otp", 999)).toEqual({ channel: "sms", identifier: "+919876543210" });
    expect(openValue(sealed, S, "otp", 1000)).toBeNull();
  });
  it("is bound to its purpose and its secret", () => {
    const sealed = sealValue("x", S, "otp", 1000);
    expect(openValue(sealed, S, "something-else", 1)).toBeNull();
    expect(openValue(sealed, "another-secret-another-secret-0123", "otp", 1)).toBeNull();
    expect(openValue(sealed, "", "otp", 1)).toBeNull();
  });
  it("refuses a changed payload and rubbish", () => {
    const sealed = sealValue("x", S, "otp", 1000);
    const [iv, body, tag] = sealed.split(".") as [string, string, string];
    const flipped = Buffer.from(body, "base64url");
    flipped[0] = (flipped[0] as number) ^ 1;
    expect(openValue(`${iv}.${flipped.toString("base64url")}.${tag}`, S, "otp", 1)).toBeNull();
    expect(openValue(`${iv}.${body}`, S, "otp", 1)).toBeNull();
    for (const junk of [undefined, "", "a", "a.b.c", ".", ".."]) expect(openValue(junk, S, "otp", 1)).toBeNull();
  });
  it("hides what it holds: the cookie text shows neither the value nor its shape", () => {
    const sealed = sealValue({ channel: "sms", identifier: "+919876543210", first: "Asha" }, S, "otp", 1000);
    const everything = [sealed, ...sealed.split(".").map((p) => Buffer.from(p, "base64url").toString("latin1"))].join("|");
    expect(everything).not.toMatch(/9876543210|Asha|identifier|channel/);
  });
  it("seals the same value differently each time", () => {
    expect(sealValue("x", S, "otp", 1000)).not.toBe(sealValue("x", S, "otp", 1000));
  });
});

describe("maskIdentifier", () => {
  it("shows enough to recognise", () => {
    expect(maskIdentifier("+919876543210")).toBe("+91 98••• ••210");
    expect(maskIdentifier("asha@example.com")).toBe("a•••@example.com");
    expect(maskIdentifier("weird")).toBe("•••");
  });
});
