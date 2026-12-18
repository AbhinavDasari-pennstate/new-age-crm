// A stand-in for everything outside this repo that sign-in talks to: Supabase Auth (GoTrue), the college's
// Google or Microsoft account, PostgREST (api.*), Cloudflare Turnstile and the SMS gateway. It runs on this
// machine for the end-to-end tests only. It mimics the contracts the SQL tests prove; it proves nothing about
// the real services. The OTP limits are the same code the unit tests use (InMemoryOtpGate).
import { createHash, randomBytes, randomInt } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { hashIdentifier, signWebhook } from "@newage/core/auth";
import { InMemoryOtpGate } from "@newage/core/auth-fakes";
import { ANON_KEY, APP, FAKE_PORT, HOOK_SECRET, SERVICE_KEY, TOTP_CODE, TURNSTILE_OK, appEnv } from "./env";
import { freshLeads, leadRpc, type LeadsState } from "./fake-leads";

type Account = { id: string; email: string; staff: boolean; roles: string[] };
const ACCOUNTS: Record<string, Account> = {
  admin: { id: "00000000-0000-4000-8000-0000000000a1", email: "admin@college.test", staff: true, roles: ["ADM"] },
  counsellor: { id: "00000000-0000-4000-8000-0000000000a3", email: "ravi@college.test", staff: true, roles: ["CNS"] },
  stranger: { id: "00000000-0000-4000-8000-0000000000b2", email: "stranger@college.test", staff: false, roles: [] },
};
const PEOPLE = [
  { id: ACCOUNTS.admin!.id, name: "Asha Admin", work_email: ACCOUNTS.admin!.email, status: "active", roles: [{ membership_id: "00000000-0000-4000-8000-0000000000c1", role: "ADM", team_id: null, valid_to: null }], mfa_enrolled: false, deleted_at: null },
  { id: "00000000-0000-4000-8000-0000000000a3", name: "Ravi Counsellor", work_email: "ravi@college.test", status: "active", roles: [{ membership_id: "00000000-0000-4000-8000-0000000000c3", role: "CNS", team_id: null, valid_to: null }], mfa_enrolled: false, deleted_at: null },
];

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
const mask = (e: string): string => (e.indexOf("@") < 2 ? e : `${e[0]}***${e.slice(e.indexOf("@"))}`);

type Factor = { id: string; userId: string; status: "unverified" | "verified" };
type State = {
  gate: InMemoryOtpGate;
  codes: Map<string, { code: string; channel: "email" | "phone" }>; // identifier -> the code Supabase Auth would have sent
  authCodes: Map<string, { user: string; challenge: string }>;
  refresh: Map<string, { user: Account | { id: string; email: string; staff: false; roles: [] }; aal: string; factorIds: string[] }>;
  factors: Factor[];
  outbox: { to: string; code: string }[];
  sms: { to: string; senderId: string; templateId: string; text: string }[];
  logouts: string[];
  invites: unknown[];
  leads: LeadsState;
};
const fresh = (): State => ({ gate: new InMemoryOtpGate(), codes: new Map(), authCodes: new Map(), refresh: new Map(), factors: [], outbox: [], sms: [], logouts: [], invites: [], leads: freshLeads() });
let st = fresh();

function tokens(user: { id: string; email: string }, aal: "aal1" | "aal2", provider: string, refreshToken?: string) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: user.id, email: user.email, aal, exp: now + 3600, iat: now, app_metadata: { provider }, user_metadata: { email_verified: true }, amr: [{ method: provider === "email" || provider === "phone" ? "otp" : "oauth" }, ...(aal === "aal2" ? [{ method: "totp" }] : [])] };
  const refresh = refreshToken ?? randomBytes(12).toString("hex");
  st.refresh.set(refresh, { user: user as Account, aal, factorIds: [] });
  return { access_token: `e2e.${b64(claims)}.sig`, refresh_token: refresh, expires_in: 3600, user: { id: user.id } };
}
const claimsOf = (auth: string | undefined): { sub?: string; email?: string; aal?: string; app_metadata?: { provider?: string } } => {
  try {
    return JSON.parse(Buffer.from((auth ?? "").replace("Bearer ", "").split(".")[1] ?? "", "base64url").toString());
  } catch {
    return {};
  }
};

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
const json = (res: ServerResponse, status: number, data: unknown): void => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
};
const fail = (res: ServerResponse, status: number, code: string, message: string): void => json(res, status, { code, message });

async function sendHook(phone: string, code: string): Promise<boolean> {
  const raw = JSON.stringify({ user: { phone: phone.replace("+", "") }, sms: { otp: code, phone: phone.replace("+", "") } });
  const ts = Math.floor(Date.now() / 1000);
  const r = await fetch(`${APP}/api/v1/hooks/send-sms`, { method: "POST", body: raw, headers: { "webhook-id": `msg_${ts}`, "webhook-timestamp": String(ts), "webhook-signature": signWebhook(HOOK_SECRET, `msg_${ts}`, ts, raw) } });
  return r.ok;
}

async function rpc(name: string, args: Record<string, unknown>, auth: string | undefined, res: ServerResponse): Promise<void> {
  const bearer = (auth ?? "").replace("Bearer ", "");
  if (name.startsWith("svc_otp_")) {
    if (bearer !== SERVICE_KEY) return fail(res, 401, "42501", "permission denied");
    const g = st.gate;
    if (name === "svc_otp_gate") {
      const r = await g.gate(args.p_channel as "sms", String(args.p_identifier_hash), String(args.p_ip_hash));
      return json(res, 200, r.allowed ? { allowed: true, ticket_id: r.ticketId } : { allowed: false, reason: r.reason, retry_after_seconds: r.retryAfterSeconds });
    }
    if (name === "svc_otp_consume") return json(res, 200, await g.consume(args.p_channel as "sms", String(args.p_identifier_hash)));
    const v = name === "svc_otp_verify_status" ? await g.verifyStatus(String(args.p_identifier_hash)) : await g.recordVerify(String(args.p_identifier_hash), args.p_success === true);
    return json(res, 200, v.locked ? { locked: true, retry_after_seconds: v.retryAfterSeconds } : { locked: false });
  }
  if (bearer === ANON_KEY || !bearer) return fail(res, 401, "42501", "permission denied");
  const c = claimsOf(auth);
  const account = Object.values(ACCOUNTS).find((a) => a.id === c.sub);
  const isStaff = account?.staff === true;
  const aal2 = c.aal === "aal2";
  if (name === "claim_staff_access") {
    if (c.app_metadata?.provider !== "google" && c.app_metadata?.provider !== "azure") return fail(res, 403, "42501", "sso_required");
    if (!isStaff) return fail(res, 403, "42501", "no_invitation");
    return json(res, 200, { roles: account.roles });
  }
  if (name === "whoami") return json(res, 200, isStaff ? { kind: "staff", id: c.sub, aal: c.aal, roles: account.roles, teams: [] } : { kind: "none", aal: c.aal });
  if (!isStaff) return fail(res, 403, "42501", "user.manage required");
  if (name === "list_staff") return json(res, 200, PEOPLE.map((p) => ({ ...p, work_email: aal2 ? p.work_email : mask(p.work_email), mfa_enrolled: st.factors.some((f) => f.userId === p.id && f.status === "verified") })));
  if (name === "staff_mfa_summary") return json(res, 200, { active: PEOPLE.length, without_mfa: PEOPLE.filter((p) => !st.factors.some((f) => f.userId === p.id && f.status === "verified")).length });
  if (name === "list_membership_grants") return json(res, 200, []);
  const led = leadRpc(st.leads, name, args, { id: c.sub ?? "", name: account?.email ?? "", roles: account?.roles ?? [], aal: c.aal ?? "aal1" });
  if (led) return json(res, led.status, led.data);
  if (!aal2) return fail(res, 403, "42501", "second factor required");
  if (name === "invite_staff") {
    st.invites.push(args);
    return json(res, 200, { grant_id: "00000000-0000-4000-8000-0000000000d1", status: "approved", second_approval_required: false });
  }
  return fail(res, 404, "42883", `no such function ${name}`);
}

// Like the real script, it fills in each widget once the page has been parsed.
const TURNSTILE_JS = `function run(){document.querySelectorAll('.cf-turnstile').forEach(function(d){var i=document.createElement('input');i.type='hidden';i.name='cf-turnstile-response';i.value='${TURNSTILE_OK}';d.appendChild(i)})}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',run)}else{run()}`;

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${FAKE_PORT}`);
  const path = url.pathname;
  const auth = req.headers.authorization;
  try {
    if (path === "/__health") return json(res, 200, { ok: true });
    if (path === "/__test/reset") { st = fresh(); return json(res, 200, { ok: true }); }
    if (path === "/__test/state") return json(res, 200, { outbox: st.outbox, sms: st.sms, logouts: st.logouts, invites: st.invites, factors: st.factors, audit: st.leads.audit, leads: st.leads.leads, timeline: st.leads.lines, tasks: st.leads.tasks });
    if (path === "/__test/clear-stages") { st.leads.stages = []; return json(res, 200, { ok: true }); }
    if (path === "/__test/seed-factor") {
      // A staff member who already set up an authenticator, so the next sign-in asks for the code only.
      st.factors.push({ id: "00000000-0000-4000-8000-0000000000f1", userId: ACCOUNTS.admin!.id, status: "verified" });
      return json(res, 200, { ok: true });
    }
    if (path === "/turnstile/api.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return void res.end(TURNSTILE_JS); }
    if (path === "/turnstile/siteverify") {
      const form = new URLSearchParams(await body(req));
      return json(res, 200, { success: form.get("response") === TURNSTILE_OK && form.get("secret") === appEnv.TURNSTILE_SECRET });
    }
    if (path === "/sms/send") {
      if (auth !== `Bearer ${appEnv.SMS_GATEWAY_KEY}`) return fail(res, 401, "401", "bad key");
      st.sms.push(JSON.parse(await body(req)) as State["sms"][number]);
      return json(res, 202, { id: `m-${st.sms.length}` });
    }

    // The college account chooser (stands in for Google or Microsoft).
    if (path === "/auth/v1/authorize") {
      const q = url.searchParams;
      const links = Object.entries(ACCOUNTS).map(([k, a]) => `<li><a href="/idp/pick?user=${k}&redirect_to=${encodeURIComponent(q.get("redirect_to") ?? "")}&code_challenge=${encodeURIComponent(q.get("code_challenge") ?? "")}&provider=${q.get("provider")}">${a.email}</a></li>`).join("");
      res.writeHead(200, { "Content-Type": "text/html" });
      return void res.end(`<!doctype html><html lang="en"><head><title>Choose an account</title></head><body><main><h1>Choose an account (${q.get("provider")})</h1><ul>${links}</ul></main></body></html>`);
    }
    if (path === "/idp/pick") {
      const code = randomBytes(10).toString("hex");
      st.authCodes.set(code, { user: url.searchParams.get("user") ?? "", challenge: url.searchParams.get("code_challenge") ?? "" });
      provider = url.searchParams.get("provider") ?? "google";
      res.writeHead(302, { Location: `${url.searchParams.get("redirect_to")}?code=${code}` });
      return void res.end();
    }
    if (path === "/auth/v1/token") {
      const b = JSON.parse((await body(req)) || "{}") as Record<string, string>;
      if (url.searchParams.get("grant_type") === "pkce") {
        const rec = st.authCodes.get(b.auth_code ?? "");
        st.authCodes.delete(b.auth_code ?? "");
        if (!rec || createHash("sha256").update(b.code_verifier ?? "").digest("base64url") !== rec.challenge) return fail(res, 400, "400", "invalid grant");
        return json(res, 200, tokens(ACCOUNTS[rec.user]!, "aal1", provider));
      }
      const r = st.refresh.get(b.refresh_token ?? "");
      if (!r) return fail(res, 400, "400", "invalid refresh token");
      return json(res, 200, tokens(r.user, r.aal as "aal1", "google"));
    }
    if (path === "/auth/v1/user") {
      const c = claimsOf(auth);
      return json(res, 200, { id: c.sub, email: c.email, factors: st.factors.filter((f) => f.userId === c.sub).map((f) => ({ id: f.id, factor_type: "totp", status: f.status })) });
    }
    if (path === "/auth/v1/factors" && req.method === "POST") {
      const c = claimsOf(auth);
      const f: Factor = { id: `00000000-0000-4000-8000-${String(randomInt(1e11, 9e11))}`, userId: c.sub ?? "", status: "unverified" };
      st.factors.push(f);
      return json(res, 200, { id: f.id, type: "totp", totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#000"/></svg>', secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/New%20Age" } });
    }
    const factorRoute = /^\/auth\/v1\/factors\/([^/]+)(?:\/(challenge|verify))?$/.exec(path);
    if (factorRoute) {
      const [, id, action] = factorRoute;
      const f = st.factors.find((x) => x.id === id);
      if (!f) return fail(res, 404, "404", "no such factor");
      if (req.method === "DELETE") { st.factors = st.factors.filter((x) => x !== f); return json(res, 200, { id }); }
      if (action === "challenge") return json(res, 200, { id: `ch-${randomBytes(4).toString("hex")}` });
      if (action === "verify") {
        const b = JSON.parse(await body(req)) as { code?: string };
        if (b.code !== TOTP_CODE) return fail(res, 400, "400", "invalid TOTP code");
        f.status = "verified";
        const c = claimsOf(auth);
        const acct = Object.values(ACCOUNTS).find((a) => a.id === c.sub)!;
        return json(res, 200, tokens(acct, "aal2", "google"));
      }
    }
    if (path === "/auth/v1/logout") { st.logouts.push((auth ?? "").replace("Bearer ", "")); return json(res, 204, {}); }

    if (path === "/auth/v1/otp") {
      const b = JSON.parse(await body(req)) as { email?: string; phone?: string };
      const code = String(randomInt(100000, 999999));
      if (b.email) {
        st.codes.set(b.email, { code, channel: "email" });
        st.outbox.push({ to: b.email, code });
        return json(res, 200, {});
      }
      st.codes.set(b.phone ?? "", { code, channel: "phone" });
      st.outbox.push({ to: b.phone ?? "", code });
      // Supabase Auth hands the code to the Send SMS hook; a hook that refuses makes the request fail.
      return (await sendHook(b.phone ?? "", code)) ? json(res, 200, {}) : fail(res, 500, "500", "Error sending sms");
    }
    if (path === "/auth/v1/verify") {
      const b = JSON.parse(await body(req)) as { email?: string; phone?: string; token?: string };
      const id = b.email ?? b.phone ?? "";
      const rec = st.codes.get(id);
      if (!rec || rec.code !== b.token) return fail(res, 403, "403", "Token has expired or is invalid");
      st.codes.delete(id);
      return json(res, 200, tokens({ id: `00000000-0000-4000-8000-${hashIdentifier("x", id).slice(0, 12)}`, email: id }, "aal1", rec.channel));
    }

    const m = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(path);
    if (m) return await rpc(m[1] ?? "", JSON.parse((await body(req)) || "{}") as Record<string, unknown>, auth, res);
    fail(res, 404, "404", `no route ${path}`);
  } catch (e) {
    fail(res, 500, "500", String(e));
  }
});
let provider = "google";

server.listen(FAKE_PORT, "127.0.0.1", () => console.log(`fake backend on ${FAKE_PORT}`));
