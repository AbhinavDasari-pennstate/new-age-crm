import { createHmac, timingSafeEqual } from "node:crypto";

// A small signed value for a short-lived cookie (who a code was sent to). Not a session: no tokens, one purpose.
export function sealValue(value: unknown, secret: string, purpose: string, expiresAtSeconds: number): string {
  const payload = Buffer.from(JSON.stringify({ v: value, e: expiresAtSeconds })).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(`${purpose}.${payload}`).digest("base64url")}`;
}

export function openValue<T>(sealed: string | undefined, secret: string, purpose: string, nowSeconds: number): T | null {
  const [payload = "", sig = "", ...extra] = (sealed ?? "").split(".");
  if (!secret || !sealed || extra.length > 0) return null;
  const expected = createHmac("sha256", secret).update(`${purpose}.${payload}`).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { v: T; e: number };
    return typeof d.e === "number" && d.e > nowSeconds ? d.v : null; // the purpose is inside the signature, so a value for another purpose never opens here
  } catch {
    return null;
  }
}

// "+91 98••• ••210" and "a•••@example.com", enough to recognise, not enough to learn.
export function maskIdentifier(id: string): string {
  if (id.startsWith("+91") && id.length === 13) return `+91 ${id.slice(3, 5)}••• ••${id.slice(10)}`;
  const at = id.indexOf("@");
  return at > 0 ? `${id.slice(0, 1)}•••${id.slice(at)}` : "•••";
}
