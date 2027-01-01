import { Envelope, LocalKeyProvider } from "@newage/core/crypto";
import { LocalProvider } from "@newage/core/messaging";
import { createHmac } from "node:crypto";
import { COLLEGE_SLUG, FAKE, MESSAGING_WEBHOOK_SECRET, SESSION_SECRET } from "./env";

// What the worker would have written, and what a provider would send, for the specs that look at messages. The key is the one the app
// derives in test builds, so what the spec encrypts is what the lead page opens.
const env = new Envelope(new LocalKeyProvider(createHmac("sha256", SESSION_SECRET).update("local-contact-root").digest()), COLLEGE_SLUG);
export const local = new LocalProvider({ webhookSecret: MESSAGING_WEBHOOK_SECRET });

/** A message's text as the timeline stores it: bound to the conversation (or the lead) under the message field. */
export async function sealMessage(text: string, subjectId: string): Promise<string> {
  return `\\x${(await env.encrypt(text, { field: "message_body", subjectId })).toString("hex")}`;
}

/** One message line on a lead's timeline, as the worker leaves it after a send (outbound) or an inbound reply. */
export async function addMessageLine(o: { lead: string; kind: "whatsapp" | "sms" | "email"; direction: "inbound" | "outbound"; text: string; status?: string; template?: string; failure?: string; agoMs?: number; actor?: "system" }): Promise<void> {
  const q = new URLSearchParams({ lead: o.lead, kind: o.kind, direction: o.direction, body_enc: await sealMessage(o.text, o.lead), ago: String(o.agoMs ?? 0) });
  if (o.status) q.set("status", o.status);
  if (o.template) q.set("template", o.template);
  if (o.failure) q.set("failure", o.failure);
  if (o.actor) q.set("actor", o.actor);
  await fetch(`${FAKE}/__test/message-line?${q.toString()}`);
}

/** One row of a lead's pending list (waiting, failed or stopped), as the worker leaves it. */
export async function addSend(o: { lead: string; template: string; status: "queued" | "sending" | "failed" | "cancelled"; code?: string; agoMs?: number }): Promise<void> {
  const q = new URLSearchParams({ lead: o.lead, template: o.template, status: o.status, ago: String(o.agoMs ?? 0) });
  if (o.code) q.set("code", o.code);
  await fetch(`${FAKE}/__test/send?${q.toString()}`);
}

/** Change what the college's templates are: none (and back again), an email one or a system one added, or none that a person could send. */
export async function setTemplates(op: "clear" | "restore" | "email" | "system" | "unready"): Promise<void> {
  await fetch(`${FAKE}/__test/templates?op=${op}`);
}
