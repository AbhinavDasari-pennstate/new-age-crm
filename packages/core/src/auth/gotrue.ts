import type { OtpChannel } from "./otp-policy";
import type { AuthBackend, Session } from "./ports";

export class GoTrueError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export type Factor = { id: string; type: string; status: string };

type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; user?: { id?: string } };

// Supabase Auth (GoTrue) over its REST interface. fetch is injected so a test can stand in for the service.
export class GoTrue implements AuthBackend {
  private readonly base: string;
  constructor(private readonly cfg: { baseUrl: string; anonKey: string; fetch?: typeof fetch }) {
    this.base = `${cfg.baseUrl.replace(/\/$/, "")}/auth/v1`;
  }

  private async call(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<{ status: number; json: unknown }> {
    const res = await (this.cfg.fetch ?? fetch)(`${this.base}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: { apikey: this.cfg.anonKey, "Content-Type": "application/json", ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json };
  }

  private toSession(json: unknown): Session {
    const t = (json ?? {}) as TokenResponse;
    if (!t.access_token || !t.refresh_token || !t.user?.id) throw new GoTrueError("Supabase Auth returned no session", 502);
    return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresIn: t.expires_in ?? 3600, userId: t.user.id };
  }

  async sendOtp(input: { channel: OtpChannel; identifier: string }): Promise<void> {
    const body = input.channel === "email" ? { email: input.identifier, create_user: true } : { phone: input.identifier, create_user: true, ...(input.channel === "whatsapp" ? { channel: "whatsapp" } : {}) };
    const r = await this.call("/otp", { body });
    if (r.status >= 400) throw new GoTrueError("Supabase Auth refused to send a code", r.status);
  }

  async verifyOtp(input: { channel: OtpChannel; identifier: string; code: string }): Promise<{ ok: true; session: Session } | { ok: false; reason: "invalid" }> {
    const body = input.channel === "email"
      ? { type: "email", email: input.identifier, token: input.code }
      : { type: "sms", phone: input.identifier, token: input.code };
    const r = await this.call("/verify", { body });
    if (r.status >= 500) throw new GoTrueError("Supabase Auth is unavailable", r.status);
    if (r.status >= 400) return { ok: false, reason: "invalid" };
    return { ok: true, session: this.toSession(r.json) };
  }

  authorizeUrl(input: { provider: "google" | "azure"; redirectTo: string; codeChallenge: string }): string {
    const q = new URLSearchParams({ provider: input.provider, redirect_to: input.redirectTo, code_challenge: input.codeChallenge, code_challenge_method: "s256", scopes: "email" });
    return `${this.base}/authorize?${q.toString()}`;
  }

  async exchangeCode(input: { authCode: string; codeVerifier: string }): Promise<Session> {
    const r = await this.call("/token?grant_type=pkce", { body: { auth_code: input.authCode, code_verifier: input.codeVerifier } });
    if (r.status >= 400) throw new GoTrueError("The sign-in code was not accepted", r.status);
    return this.toSession(r.json);
  }

  async refresh(refreshToken: string): Promise<Session> {
    const r = await this.call("/token?grant_type=refresh_token", { body: { refresh_token: refreshToken } });
    if (r.status >= 400) throw new GoTrueError("The session could not be refreshed", r.status);
    return this.toSession(r.json);
  }

  async listFactors(accessToken: string): Promise<Factor[]> {
    const r = await this.call("/user", { token: accessToken });
    if (r.status >= 400) throw new GoTrueError("Could not read the account", r.status);
    const factors = (r.json as { factors?: { id: string; factor_type: string; status: string }[] } | null)?.factors ?? [];
    return factors.map((f) => ({ id: f.id, type: f.factor_type, status: f.status }));
  }

  async enrolTotp(accessToken: string, friendlyName: string): Promise<{ factorId: string; qrSvg: string; secret: string; uri: string }> {
    const r = await this.call("/factors", { token: accessToken, body: { factor_type: "totp", friendly_name: friendlyName, issuer: "New Age" } });
    const j = r.json as { id?: string; totp?: { qr_code?: string; secret?: string; uri?: string } } | null;
    if (r.status >= 400 || !j?.id || !j.totp) throw new GoTrueError("Could not start the authenticator setup", r.status);
    return { factorId: j.id, qrSvg: j.totp.qr_code ?? "", secret: j.totp.secret ?? "", uri: j.totp.uri ?? "" };
  }

  async unenrol(accessToken: string, factorId: string): Promise<void> {
    const r = await this.call(`/factors/${encodeURIComponent(factorId)}`, { token: accessToken, method: "DELETE" });
    if (r.status >= 400) throw new GoTrueError("Could not remove the unfinished authenticator", r.status);
  }

  async challenge(accessToken: string, factorId: string): Promise<string> {
    const r = await this.call(`/factors/${encodeURIComponent(factorId)}/challenge`, { token: accessToken, body: {} });
    const id = (r.json as { id?: string } | null)?.id;
    if (r.status >= 400 || !id) throw new GoTrueError("Could not start the authenticator check", r.status);
    return id;
  }

  async verifyFactor(accessToken: string, factorId: string, challengeId: string, code: string): Promise<{ ok: true; session: Session } | { ok: false; reason: "invalid" }> {
    const r = await this.call(`/factors/${encodeURIComponent(factorId)}/verify`, { token: accessToken, body: { challenge_id: challengeId, code } });
    if (r.status >= 500) throw new GoTrueError("Supabase Auth is unavailable", r.status);
    if (r.status >= 400) return { ok: false, reason: "invalid" };
    return { ok: true, session: this.toSession(r.json) };
  }

  // Best effort: ends this session at Supabase Auth so its refresh token stops working. A failure here never blocks a sign-out.
  // Always "local": without a scope Supabase ends every session of the person, so signing out on one device, or one device
  // going idle, would sign them out everywhere.
  async logout(accessToken: string): Promise<void> {
    try {
      await this.call("/logout?scope=local", { token: accessToken, body: {} });
    } catch {
      /* the cookie is cleared by the caller either way */
    }
  }
}
