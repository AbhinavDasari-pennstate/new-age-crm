import type { GatewayMessage, SmsGateway } from "./ports";

// A generic JSON-over-HTTPS SMS gateway. The vendor is not chosen yet (the contract follows the quotes), so
// this is the thin shape most Indian gateways share: the DLT fields in, a message id out. When the vendor is
// known, replace this class and keep the SmsGateway port; nothing else changes.
export class HttpSmsGateway implements SmsGateway {
  constructor(private readonly cfg: { url: string; apiKey: string; fetch?: typeof fetch }) {}

  async send(message: GatewayMessage): Promise<{ id: string }> {
    const res = await (this.cfg.fetch ?? fetch)(this.cfg.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.cfg.apiKey}` },
      body: JSON.stringify(message),
    });
    if (!res.ok) throw new Error(`The SMS gateway answered ${res.status}`);
    const json = (await res.json().catch(() => null)) as { id?: unknown } | null;
    return { id: typeof json?.id === "string" ? json.id : `sent-${Date.now()}` };
  }
}
