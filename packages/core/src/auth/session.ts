import { createHmac, timingSafeEqual } from "node:crypto";

// Sessions (blueprint section 5). The browser holds one signed cookie that carries the Supabase tokens and two
// clocks: when the sign-in happened (absolute) and when the person last did anything (idle). Both are checked
// on every request by apps/web/proxy.ts. Time comes in as a parameter so a test can move it.
export const sessionPolicy = {
  applicant: { idleSeconds: 30 * 60, absoluteSeconds: 7 * 24 * 3600 },
  // Staff: the blueprint fixes the applicant numbers only. 30 minutes idle and one working day are this milestone's defaults.
  staff: { idleSeconds: 30 * 60, absoluteSeconds: 12 * 3600 },
} as const;

export type SessionKind = keyof typeof sessionPolicy;
export type SessionData = {
  kind: SessionKind;
  sub: string;
  accessToken: string;
  refreshToken: string;
  accessExp: number; // seconds since the epoch, from the access token
  issuedAt: number;
  lastActive: number;
  // The language the person chose, so a sign-out or an expiry can answer in it.
  lang?: "en" | "hi";
};

const b64 = (b: Buffer | string): string => Buffer.from(b).toString("base64url");
const sign = (payload: string, secret: string): Buffer => createHmac("sha256", secret).update(payload).digest();

export function sealSession(data: SessionData, secret: string): string {
  if (!secret) throw new Error("A session secret is required");
  const payload = b64(JSON.stringify(data));
  return `${payload}.${b64(sign(payload, secret))}`;
}

export type OpenResult =
  | { ok: true; session: SessionData }
  | { ok: false; reason: "malformed" | "tampered" }
  // An expired session is still ours (the signature held): it comes back so the caller can end it at Supabase Auth.
  | { ok: false; reason: "idle" | "absolute"; session: SessionData };

const isSession = (v: unknown): v is SessionData => {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  return (s.kind === "applicant" || s.kind === "staff") && typeof s.sub === "string" && typeof s.accessToken === "string" && typeof s.refreshToken === "string"
    && [s.accessExp, s.issuedAt, s.lastActive].every((n) => typeof n === "number" && Number.isFinite(n))
    && (s.lang === undefined || s.lang === "en" || s.lang === "hi");
};

export function openSession(cookie: string, secret: string, nowSeconds: number): OpenResult {
  const parts = cookie.split(".");
  if (parts.length !== 2) return { ok: false, reason: "malformed" };
  const [payload = "", sig = ""] = parts;
  if (!secret) return { ok: false, reason: "tampered" };
  const expected = sign(payload, secret);
  const got = Buffer.from(sig, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return { ok: false, reason: "tampered" };
  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!isSession(data)) return { ok: false, reason: "malformed" };
  const policy = sessionPolicy[data.kind];
  if (nowSeconds - data.issuedAt >= policy.absoluteSeconds) return { ok: false, reason: "absolute", session: data };
  if (nowSeconds - data.lastActive >= policy.idleSeconds) return { ok: false, reason: "idle", session: data };
  return { ok: true, session: data };
}

// Activity moves the idle clock only. The absolute clock never slides.
export const touchSession = (s: SessionData, nowSeconds: number): SessionData => ({ ...s, lastActive: nowSeconds });

export type TokenClaims = {
  aal?: string;
  exp?: number;
  sub?: string;
  email?: string;
  phone?: string;
  amr?: { method?: string }[];
  // Supabase Auth names how the person signed in: "google" or "azure" for college SSO, "email" or "phone" for a one-time code.
  app_metadata?: { provider?: string; providers?: string[] };
};

/** The SSO providers a staff session may come from. The applicant one-time code is not one of them (R1-M4 follow-up 15). */
export const STAFF_SSO_PROVIDERS = ["google", "azure"] as const;

/** True when this token came from college SSO. A staff-only page checks this and the session kind, not just a valid session. */
export const isStaffSso = (c: TokenClaims): boolean => (STAFF_SSO_PROVIDERS as readonly string[]).includes(c.app_metadata?.provider ?? "");

// Reads a token's claims WITHOUT checking its signature. Only for choosing what to show: every decision about
// data is made by the database from the token it verifies itself.
export function decodeClaims(jwt: string): TokenClaims {
  try {
    const part = jwt.split(".")[1];
    if (!part) return {};
    const v: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return typeof v === "object" && v !== null ? (v as TokenClaims) : {};
  } catch {
    return {};
  }
}
