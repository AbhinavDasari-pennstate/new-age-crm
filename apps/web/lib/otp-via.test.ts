import { hashIdentifier } from "@newage/core/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codeWentOnWhatsApp } from "./otp-via";
import { ENV, fakeFetch } from "./test-support";

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("codeWentOnWhatsApp", () => {
  it("asks by the number's keyed hash and says yes only for whatsapp", async () => {
    const f = fakeFetch({ svc_otp_via: { json: "whatsapp" } });
    vi.stubGlobal("fetch", f.fetch);
    expect(await codeWentOnWhatsApp("+919876543210")).toBe(true);
    expect(f.calls.map((c) => JSON.parse(c.body))).toEqual([{ p_identifier_hash: hashIdentifier(ENV.OTP_HASH_SECRET ?? "", "+919876543210") }]);
    for (const json of [null, "sms", "carrier-pigeon"]) {
      vi.stubGlobal("fetch", fakeFetch({ svc_otp_via: { json } }).fetch);
      expect(await codeWentOnWhatsApp("+919876543210"), String(json)).toBe(false);
    }
  });

  it("reads as SMS, never as an error on the screen, when the database does not answer or the server is not set up", async () => {
    vi.stubGlobal("fetch", fakeFetch({ svc_otp_via: { status: 500, json: { code: "XX000", message: "down" } } }).fetch);
    expect(await codeWentOnWhatsApp("+919876543210")).toBe(false);
    vi.stubEnv("OTP_HASH_SECRET", "");
    expect(await codeWentOnWhatsApp("+919876543210")).toBe(false);
  });
});
