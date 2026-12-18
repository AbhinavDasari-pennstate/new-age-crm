import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clientIp, hashIdentifier, hashIp, normaliseEmail, normalisePhone, otpLimits } from "./otp-policy";

describe("normalisePhone", () => {
  it("turns every common way of writing one Indian mobile number into one E.164 form", () => {
    for (const raw of ["+91 98765 43210", "98765 43210", "098765 43210", "919876543210", "+91-98765-43210", "0091 98765 43210", " (98765) 43210 "]) {
      expect(normalisePhone(raw), raw).toBe("+919876543210");
    }
  });
  it("refuses what is not an Indian mobile number", () => {
    for (const raw of ["", "12345", "+1 415 555 0100", "5876543210", "98765432101", "98765 4321", "abcdefghij", "+91 98765 4321x"]) {
      expect(normalisePhone(raw), raw).toBeNull();
    }
  });
});

describe("normaliseEmail", () => {
  it("trims and lower-cases", () => expect(normaliseEmail("  Asha.K@Example.COM ")).toBe("asha.k@example.com"));
  it("refuses what is not an address", () => {
    for (const raw of ["", "no-at-sign", "a@b", "a b@c.com", "a@@c.com", `${"a".repeat(250)}@c.com`]) expect(normaliseEmail(raw), raw).toBeNull();
  });
});

describe("hashing", () => {
  it("is keyed, stable, and the same person under any spelling and either channel", () => {
    const a = hashIdentifier("k1", normalisePhone("98765 43210")!);
    expect(a).toBe(hashIdentifier("k1", normalisePhone("+91 9876543210")!));
    expect(a).not.toBe(hashIdentifier("k2", normalisePhone("98765 43210")!));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain("9876543210");
  });
  it("tells a phone from an email", () => expect(hashIdentifier("k", "+919876543210")).not.toBe(hashIdentifier("k", "919876543210@x.in")));
  it("groups one IPv6 /64 as one address, so a rotating suffix does not dodge the limit", () => {
    expect(hashIp("k", "2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(hashIp("k", "2001:0db8:0001:0002:0:0:0:1"));
    expect(hashIp("k", "2001:db8:1:2::1")).toBe(hashIp("k", "2001:db8:1:2:ffff::")); // :: expands inside the /64
    expect(hashIp("k", "2001:db8:1:3::1")).not.toBe(hashIp("k", "2001:db8:1:2::1"));
    expect(hashIp("k", "203.0.113.5")).not.toBe(hashIp("k", "203.0.113.6"));
    expect(hashIp("k", "::ffff:203.0.113.5")).toBe(hashIp("k", "203.0.113.5"));
  });
});

describe("clientIp", () => {
  it("takes the viewer address the trusted proxies appended, never what the client wrote", () => {
    // client wrote 1.1.1.1; CloudFront appended the viewer 203.0.113.9; the load balancer appended the CloudFront edge.
    expect(clientIp("1.1.1.1, 203.0.113.9, 130.176.0.1", 1)).toBe("203.0.113.9");
    expect(clientIp("203.0.113.9", 0)).toBe("203.0.113.9");
    expect(clientIp("203.0.113.9", 3)).toBe("203.0.113.9");
  });
  it("returns null when there is nothing to trust", () => {
    expect(clientIp(null, 1)).toBeNull();
    expect(clientIp("", 1)).toBeNull();
  });
});

describe("the limits match the database", () => {
  it("has the same numbers as app.otp_limits() in the migration", () => {
    const sql = readFileSync(new URL("../../../../supabase/migrations/20261218300400_otp_gate.sql", import.meta.url), "utf8");
    const num = (key: string) => Number(new RegExp(`'${key}', (\\d+)`).exec(sql)?.[1]);
    expect({
      cooldownSeconds: num("cooldown_seconds"), identifierHour: num("identifier_hour"), identifierDay: num("identifier_day"),
      ipHour: num("ip_hour"), ipDay: num("ip_day"), smsGlobalDay: num("sms_global_day"), ticketTtlSeconds: num("ticket_ttl_seconds"),
      verifyMaxFailures: num("verify_max_failures"), verifyWindowMinutes: num("verify_window_minutes"), lockoutMinutes: num("lockout_minutes"),
    }).toEqual({ ...otpLimits });
  });
});
