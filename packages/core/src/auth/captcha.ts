import type { CaptchaVerifier } from "./ports";

// Cloudflare Turnstile server-side check. Fails closed: no token, a rejected token, a bad status or an
// unreachable Cloudflare all answer false.
export class TurnstileVerifier implements CaptchaVerifier {
  constructor(private readonly cfg: { secret: string; fetch?: typeof fetch; url?: string }) {}

  async verify(token: string, ip: string | null): Promise<boolean> {
    if (!token.trim()) return false;
    const form = new URLSearchParams({ secret: this.cfg.secret, response: token });
    if (ip) form.set("remoteip", ip);
    try {
      const res = await (this.cfg.fetch ?? fetch)(this.cfg.url ?? "https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
      if (!res.ok) return false;
      const json: unknown = await res.json();
      return typeof json === "object" && json !== null && (json as { success?: unknown }).success === true;
    } catch {
      return false;
    }
  }
}
