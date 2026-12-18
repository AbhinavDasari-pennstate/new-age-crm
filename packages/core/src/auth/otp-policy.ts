import { createHmac } from "node:crypto";

// OTP policy: how an identifier is written down, hashed and counted. The numbers are the ones in
// app.otp_limits() (supabase/migrations/20261218300400_otp_gate.sql); a test pins the two together.
// The database enforces them; these are for the fakes and for messages.
export const otpLimits = {
  cooldownSeconds: 30,
  identifierHour: 5,
  identifierDay: 10,
  ipHour: 30,
  ipDay: 100,
  smsGlobalDay: 2000,
  ticketTtlSeconds: 120,
  verifyMaxFailures: 5,
  verifyWindowMinutes: 15,
  lockoutMinutes: 30,
} as const;

export type OtpChannel = "sms" | "email" | "whatsapp";

// One Indian mobile number, however it was typed, as +91 and ten digits starting 6 to 9. Anything else is null:
// the product serves Indian colleges, and an unexpected country code is the shape of an SMS-pumping attempt.
export function normalisePhone(raw: string): string | null {
  let digits = raw.replace(/[\s\-().]/g, "");
  if (!/^\+?\d+$/.test(digits)) return null;
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

export function normaliseEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(e) ? e : null;
}

const hmac = (secret: string, text: string): string => createHmac("sha256", secret).update(text).digest("hex");

// The keyed hash the limits count by. A phone is a phone on any channel (SMS or WhatsApp share one count).
export function hashIdentifier(secret: string, normalised: string): string {
  return hmac(secret, `${normalised.startsWith("+") ? "phone" : "email"}:${normalised}`);
}

function expandIpv6(ip: string): string[] | null {
  const [head, tail, ...rest] = ip.split("::");
  if (rest.length > 0) return null;
  const h = head ? head.split(":") : [];
  const t = tail === undefined ? [] : tail ? tail.split(":") : [];
  const fill = 8 - h.length - t.length;
  if ((tail === undefined && h.length !== 8) || fill < (tail === undefined ? 0 : 1)) return null;
  const groups = tail === undefined ? h : [...h, ...Array<string>(fill).fill("0"), ...t];
  return groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g)) ? groups.map((g) => g.toLowerCase().padStart(4, "0")) : null;
}

// An IPv6 address counts as its /64: a subscriber gets a whole /64, so a rotating suffix must not dodge the limit.
export function ipKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1]) return mapped[1];
  if (!ip.includes(":")) return ip;
  const groups = expandIpv6(ip);
  return groups ? `${groups.slice(0, 4).join(":")}::/64` : ip;
}

export function hashIp(secret: string, ip: string): string {
  return hmac(secret, `ip:${ipKey(ip)}`);
}

// The visitor's address from X-Forwarded-For. Each trusted proxy appends the address it saw, so the entries on
// the right are trustworthy and anything the client wrote sits on the left. `trustedHops` is how many entries
// the last proxies added after the viewer's (the load balancer adds the CloudFront edge: 1).
export function clientIp(forwardedFor: string | null | undefined, trustedHops: number): string | null {
  const parts = (forwardedFor ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  return parts[Math.max(0, parts.length - 1 - trustedHops)] ?? null;
}
