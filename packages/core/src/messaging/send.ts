import type { Envelope } from "../crypto/envelope";
import type { MessagingApi } from "./api";
import { ProviderError, type MessagingProviders } from "./provider";
import { isWithdrawPurpose, withdrawLink } from "../privacy/withdraw-link";
import { hasReferenceSlot, hasResumeSlot, hasWithdrawSlot, RenderError, renderBody } from "./render";
import { fieldNames, type ClaimedSend } from "./types";

// The last gate before a message leaves. The database has already said the send is lawful (an opt-in for this number, no
// marketing to a minor's profile, inside the window for free text); this adds what only the sender can check: the template
// is registered for the channel it goes on, a promotional SMS has been scrubbed against the do-not-disturb register, and the
// values fit the text. Any "no" here is a refusal that sends nothing and says why.

export class SendRefused extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const hex = (s: string): Buffer => Buffer.from(s, "hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SendSummary = { sent: number; failed: number; retried: number; unrecorded: number };

export class MessageSender {
  /** `withdraw` is what makes the link in a marketing footer: the web app's public address and the secret that signs it. The same address makes the link back to an unfinished application. Without it a text with either slot is not sent. */
  constructor(private readonly d: { api: MessagingApi; env: Envelope; providers: MessagingProviders; withdraw?: { baseUrl: string; secret: string } }) {}

  /** What goes out for one claimed send. Throws SendRefused or ProviderError; returns the provider's id and the text that was sent. */
  async deliver(job: ClaimedSend): Promise<{ providerMessageId: string; text: string }> {
    const { env, providers } = this.d;
    const dest = await env.decrypt(hex(job.dest_enc), { field: job.channel === "email" ? fieldNames.email : fieldNames.phone, subjectId: job.subject_id });
    const t = job.template;

    if (!t) {
      if (job.channel !== "whatsapp" || !job.free_text_enc) throw new SendRefused("text_not_allowed");
      if (!providers.whatsapp) throw new SendRefused("no_provider");
      const text = await env.decrypt(hex(job.free_text_enc), { field: fieldNames.text, subjectId: job.subject_id });
      return { providerMessageId: (await providers.whatsapp.sendText({ to: dest, text })).id, text };
    }
    if (t.channel !== job.channel) throw new SendRefused("channel_mismatch");

    let values: string[] = [];
    if (job.vars_enc) {
      const parsed: unknown = JSON.parse(await env.decrypt(hex(job.vars_enc), { field: fieldNames.vars, subjectId: job.subject_id }));
      if (!Array.isArray(parsed) || !parsed.every((v) => typeof v === "string")) throw new SendRefused("bad_variables");
      values = parsed as string[];
    }
    // The link carries the person's reference and the purpose the message relied on, so it can withdraw exactly that consent.
    let withdrawUrl: string | null = null;
    if (hasWithdrawSlot(t.body) && this.d.withdraw && job.enquiry_ref && isWithdrawPurpose(job.purpose)) {
      try {
        withdrawUrl = withdrawLink({ ...this.d.withdraw, enquiryRef: job.enquiry_ref, purpose: job.purpose, lang: t.language });
      } catch {
        withdrawUrl = null;
      }
    }
    let resumeUrl: string | null = null;
    if (hasResumeSlot(t.body) && this.d.withdraw && job.resume_application_id && UUID.test(job.resume_application_id)) {
      const u = new URL(`/account/resume/${job.resume_application_id}`, this.d.withdraw.baseUrl);
      if (t.language === "hi") u.searchParams.set("lang", "hi");
      resumeUrl = u.toString();
    }
    let text: string;
    try {
      text = renderBody(t, values, job.enquiry_ref, withdrawUrl, resumeUrl);
    } catch (e) {
      throw new SendRefused(e instanceof RenderError ? e.code : "bad_variables");
    }

    if (t.channel === "sms") {
      // A DLT operator drops a message whose template id, header or text is not the registered one. Nothing is sent without all three.
      if (!t.dlt_template_id || !t.dlt_header || !t.dlt_category) throw new SendRefused("template_unregistered");
      if (!providers.sms) throw new SendRefused("no_provider");
      if (t.dlt_category === "promotional") {
        // A promotional SMS goes only to a number checked against the do-not-disturb register just now. No register, no send.
        if (!providers.dnd) throw new SendRefused("dnd_not_configured");
        let onDnd: boolean;
        try {
          onDnd = await providers.dnd.isOnDnd(dest);
        } catch (e) {
          throw e instanceof ProviderError ? e : new ProviderError("the DND register did not answer", "dnd_unavailable", true);
        }
        if (onDnd) throw new SendRefused("dnd");
      }
      return { providerMessageId: (await providers.sms.send({ to: dest, senderId: t.dlt_header, templateId: t.dlt_template_id, text })).id, text };
    }
    if (t.channel === "whatsapp") {
      if (!t.wa_template_name || t.wa_approval_status !== "approved") throw new SendRefused("template_unregistered");
      if (!providers.whatsapp) throw new SendRefused("no_provider");
      return { providerMessageId: (await providers.whatsapp.sendTemplate({ to: dest, templateName: t.wa_template_name, language: t.language, variables: [...values, ...(hasReferenceSlot(t.body) ? [job.enquiry_ref as string] : []), ...(withdrawUrl ? [withdrawUrl] : []), ...(resumeUrl ? [resumeUrl] : [])] })).id, text };
    }
    if (!providers.email) throw new SendRefused("no_provider");
    return { providerMessageId: (await providers.email.send({ to: dest, subject: t.subject ?? t.name, text })).id, text };
  }

  /** Claim what is due and send it. A message goes at most once: a failure to write it back is counted, never retried. */
  async run(limit: number, now?: Date): Promise<SendSummary> {
    const out: SendSummary = { sent: 0, failed: 0, retried: 0, unrecorded: 0 };
    for (const job of await this.d.api.claimSends(limit, now)) {
      let sent: { providerMessageId: string; text: string };
      try {
        sent = await this.deliver(job);
      } catch (e) {
        const retry = e instanceof ProviderError && e.retryable;
        const code = e instanceof SendRefused ? e.code : e instanceof ProviderError ? e.code : "send_error";
        const r = await this.d.api.markFailed({ sendId: job.id, code, ...(retry ? { retryAfterSeconds: 60 * 2 ** Math.max(0, job.attempts - 1) } : {}) }, now).catch(() => null);
        if (r?.status === "queued") out.retried += 1;
        else out.failed += 1;
        continue;
      }
      try {
        const bodyEnc = await this.d.env.encrypt(sent.text, { field: fieldNames.body, subjectId: job.subject_id });
        await this.d.api.markSent({ sendId: job.id, provider: this.d.providers.name, providerMessageId: sent.providerMessageId, bodyEnc }, now);
        out.sent += 1;
      } catch {
        // The provider has the message. It is not sent again: the lease runs out and staff see it failed, not duplicated.
        out.unrecorded += 1;
      }
    }
    return out;
  }
}
