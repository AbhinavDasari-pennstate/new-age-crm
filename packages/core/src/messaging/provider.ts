import type { GatewayMessage, SmsGateway } from "../auth/ports";
import type { Channel, ParsedEvent } from "./types";

// Every outside messaging service sits behind one of these ports. No provider is chosen yet (the college has no DLT entity, no
// WhatsApp Business account and no contract), so the only implementation is the local one in ./local-provider, which dev and
// test use. When a provider is chosen, an adapter implements these and is selected in ./runtime; nothing else changes.

export class ProviderError extends Error {
  constructor(message: string, readonly code: string, readonly retryable: boolean) {
    super(message);
  }
}

export type WhatsAppProvider = {
  /** A template the provider has approved, with its variables in order. */
  sendTemplate(m: { to: string; templateName: string; language: string; variables: string[] }): Promise<{ id: string }>;
  /** Free text, which a provider accepts only inside the 24 hour window; the database has already checked it. */
  sendText(m: { to: string; text: string }): Promise<{ id: string }>;
};

export type EmailProvider = {
  send(m: { to: string; subject: string; text: string }): Promise<{ id: string }>;
};

/** The do-not-disturb register. Answers true when the number is on it. Throws when it cannot answer: then nothing is sent. */
export type DndScrubber = {
  isOnDnd(e164: string): Promise<boolean>;
};

/** One provider's webhook: whether a request is really from it, and what it says. */
export type WebhookCodec = {
  verify(req: { rawBody: string; headers: Record<string, string | undefined>; nowSeconds: number }): boolean;
  /** Throws on a body that is not what the provider sends. */
  parse(rawBody: string): ParsedEvent[];
};

export type MessagingProviders = {
  name: string;
  sms: SmsGateway | null;
  whatsapp: WhatsAppProvider | null;
  email: EmailProvider | null;
  dnd: DndScrubber | null;
  webhooks: Partial<Record<Channel, WebhookCodec>>;
};

export type { GatewayMessage, SmsGateway };
