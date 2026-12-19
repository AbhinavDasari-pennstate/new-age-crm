import { createHmac, randomUUID } from "node:crypto";
import { FakeContactProtector } from "@newage/core/enquiry-fakes";
import { isAdultOn, isoToday, type IsoDate } from "@newage/core/enquiry-client";

// What the two flow tests (turning18.int.test.ts, frozen_profile.int.test.ts) share: the local stack's address and keys, JWTs
// minted from its own secret, and accounts made through the sign-in service's admin interface. Nothing here is committed that
// is a secret: the three PROBE_ values come from `supabase status` in the postgrest-flows CI job.
// These tests CHANGE data (they make profiles, move ownership, freeze and erase), so they run in their own CI job with a fresh
// stack and the matrix fixture, never beside the probe, which expects the fixture to stay as it was loaded.
const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Run \`supabase start\` and export its status (see the postgrest-flows job in .github/workflows/ci.yml).`);
  return v;
};
export const apiUrl = need("PROBE_API_URL").replace(/\/$/, "");
export const anonKey = need("PROBE_ANON_KEY");
const jwtSecret = need("PROBE_JWT_SECRET");

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
export function mint(claims: Record<string, unknown>): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const body = b64({ aud: "authenticated", iat: now, exp: now + 600, ...claims });
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}
export const serviceToken = (): string => mint({ role: "service_role" });
export const userToken = (sub: string, aal: "aal1" | "aal2" = "aal1"): string => mint({ role: "authenticated", sub, aal });

/** The local gateway wants the stack's own key in `apikey`; the minted token goes in Authorization, as the probe does. */
export const stackFetch: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  headers.set("apikey", anonKey);
  return fetch(input, { ...init, headers });
};

/** A holder's session in the database: a user the sign-in service knows, so the account tables' foreign keys hold. */
export async function newUser(label: string): Promise<{ id: string; email: string }> {
  const email = `${label}-${randomUUID().slice(0, 8)}@flows.example.test`;
  const res = await stackFetch(`${apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: { Authorization: `Bearer ${serviceToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, email_confirm: true }),
  });
  if (!res.ok) throw new Error(`could not make a user: ${res.status} ${await res.text()}`);
  const j = (await res.json()) as { id?: string };
  if (!j.id) throw new Error("the sign-in service made a user but gave no id");
  return { id: j.id, email };
}

export async function call(token: string, fn: string, body: unknown = {}): Promise<{ status: number; json: unknown }> {
  const res = await stackFetch(`${apiUrl}/rest/v1/rpc/${fn}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: text ? (JSON.parse(text) as unknown) : null };
}

/** The first day (counting from the real today) on which someone born on `dob` is an adult, by the product's own rule. */
export function eighteenthBirthday(dob: IsoDate): IsoDate {
  const d = new Date(`${isoToday()}T00:00:00Z`);
  for (let i = 0; i < 400 * 366; i += 1) {
    const iso = isoToday(d);
    if (isAdultOn(dob, iso)) return iso;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  throw new Error("no 18th birthday found");
}
/** A date of birth that makes the person a minor today, with the 18th birthday a few days off. */
export function minorDob(): IsoDate {
  const d = new Date(`${isoToday()}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - 18);
  d.setUTCDate(d.getUTCDate() + 5);
  let dob = isoToday(d);
  while (isAdultOn(dob, isoToday())) {
    d.setUTCDate(d.getUTCDate() + 1);
    dob = isoToday(d);
  }
  return dob;
}
export const addDays = (iso: IsoDate, n: number): IsoDate => isoToday(new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000));
export { FakeContactProtector };
