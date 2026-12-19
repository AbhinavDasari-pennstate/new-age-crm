import type { OtpChannel } from "./otp-policy";
import type { GateResult, OtpGate, VerifyStatus } from "./ports";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

type RpcConfig = { baseUrl: string; apiKey: string; token: string; fetch?: typeof fetch };

// Calls one function of schema api through PostgREST, as whoever owns `token`.
export async function rpc<T = unknown>(cfg: RpcConfig, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await (cfg.fetch ?? fetch)(`${cfg.baseUrl.replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: cfg.apiKey, Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const e = (json ?? {}) as { code?: string; message?: string };
    throw new ApiError(e.message ?? `api.${name} answered ${res.status}`, res.status, e.code ?? String(res.status));
  }
  return json as T;
}

const REASONS = ["cooldown", "identifier_limit", "ip_limit", "global_limit", "locked"] as const;

// The OTP limits and counters, in Postgres, reached with the service key (api.svc_otp_*). Anything unexpected
// is an error, never an allowance: the caller then refuses the request.
export class PostgrestOtpGate implements OtpGate {
  constructor(private readonly cfg: { baseUrl: string; serviceKey: string; fetch?: typeof fetch }) {}

  private call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    return rpc<T>({ baseUrl: this.cfg.baseUrl, apiKey: this.cfg.serviceKey, token: this.cfg.serviceKey, ...(this.cfg.fetch ? { fetch: this.cfg.fetch } : {}) }, `svc_otp_${name}`, args);
  }

  async gate(channel: OtpChannel, identifierHash: string, ipHash: string): Promise<GateResult> {
    const r = await this.call<{ allowed?: boolean; ticket_id?: string; reason?: string; retry_after_seconds?: number }>("gate", { p_channel: channel, p_identifier_hash: identifierHash, p_ip_hash: ipHash });
    if (r?.allowed === true && typeof r.ticket_id === "string") return { allowed: true, ticketId: r.ticket_id };
    if (r?.allowed === false && REASONS.includes(r.reason as (typeof REASONS)[number]) && typeof r.retry_after_seconds === "number") {
      return { allowed: false, reason: r.reason as (typeof REASONS)[number], retryAfterSeconds: r.retry_after_seconds };
    }
    throw new ApiError("The OTP gate gave an answer that makes no sense", 502, "bad_response");
  }

  async consume(channel: OtpChannel, identifierHash: string): Promise<boolean> {
    return (await this.call<unknown>("consume", { p_channel: channel, p_identifier_hash: identifierHash })) === true;
  }

  private status(r: { locked?: boolean; retry_after_seconds?: number } | null): VerifyStatus {
    if (r?.locked === true && typeof r.retry_after_seconds === "number") return { locked: true, retryAfterSeconds: r.retry_after_seconds };
    if (r?.locked === false) return { locked: false };
    throw new ApiError("The OTP counter gave an answer that makes no sense", 502, "bad_response");
  }

  async verifyStatus(identifierHash: string): Promise<VerifyStatus> {
    return this.status(await this.call("verify_status", { p_identifier_hash: identifierHash }));
  }

  async recordVerify(identifierHash: string, success: boolean): Promise<VerifyStatus> {
    return this.status(await this.call("record_verify", { p_identifier_hash: identifierHash, p_success: success }));
  }

  async markWhatsApp(identifierHash: string): Promise<boolean> {
    return (await this.call<unknown>("mark_whatsapp", { p_identifier_hash: identifierHash })) === true;
  }

  async via(identifierHash: string): Promise<"whatsapp" | null> {
    return (await this.call<unknown>("via", { p_identifier_hash: identifierHash })) === "whatsapp" ? "whatsapp" : null;
  }
}
