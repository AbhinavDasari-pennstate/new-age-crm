import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";

// A small sealed value for a short-lived cookie (who a code was sent to, what an enquiry form held). Encrypted and
// authenticated with AES-256-GCM under a key derived from the server secret and the purpose, so the browser that holds
// the cookie cannot read it or change it, and a value made for one purpose never opens for another. Not a session: no
// tokens, one purpose. Deflated first, so a long form (Hindi takes three bytes a letter) still fits the 4096 bytes a
// browser keeps for one cookie.
const key = (secret: string, purpose: string): Buffer => createHmac("sha256", secret).update(`seal-key|${purpose}`).digest();

export function sealValue(value: unknown, secret: string, purpose: string, expiresAtSeconds: number): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(secret, purpose), iv);
  c.setAAD(Buffer.from(purpose));
  const body = Buffer.concat([c.update(deflateRawSync(JSON.stringify({ v: value, e: expiresAtSeconds }))), c.final()]);
  return [iv, body, c.getAuthTag()].map((b) => b.toString("base64url")).join(".");
}

export function openValue<T>(sealed: string | undefined, secret: string, purpose: string, nowSeconds: number): T | null {
  const parts = (sealed ?? "").split(".");
  if (!secret || !sealed || parts.length !== 3) return null;
  try {
    const [iv, body, tag] = parts.map((p) => Buffer.from(p, "base64url")) as [Buffer, Buffer, Buffer];
    const d = createDecipheriv("aes-256-gcm", key(secret, purpose), iv);
    d.setAAD(Buffer.from(purpose));
    d.setAuthTag(tag);
    const text = inflateRawSync(Buffer.concat([d.update(body), d.final()]), { maxOutputLength: 65536 }).toString("utf8");
    const parsed = JSON.parse(text) as { v: T; e: number };
    return typeof parsed.e === "number" && parsed.e > nowSeconds ? parsed.v : null;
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
