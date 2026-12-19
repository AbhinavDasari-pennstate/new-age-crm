import type { MessagingApi } from "./api";
import { ProviderError, type MessagingProviders } from "./provider";

// A sign-in code that the SMS operator did not take goes out on WhatsApp instead, as the college's approved authentication template.
// The person asked for the code, so no opt-in is involved; the template must be the one marked as the code fallback and approved.
// With no such template, or no WhatsApp provider, there is no fallback and the hook answers the failure it had.

export class WhatsAppOtpFallback {
  constructor(private readonly d: { api: Pick<MessagingApi, "systemTemplate">; providers: Pick<MessagingProviders, "whatsapp"> }) {}

  /** True when the code went out on WhatsApp. False when there is nothing to fall back to. */
  async sendOtp(phone: string, code: string): Promise<boolean> {
    if (!this.d.providers.whatsapp || !/^\d{4,8}$/.test(code)) return false;
    const t = await this.d.api.systemTemplate("otp_fallback", "whatsapp");
    if (!t?.wa_template_name || t.variable_count !== 1) return false;
    try {
      await this.d.providers.whatsapp.sendTemplate({ to: phone, templateName: t.wa_template_name, language: t.language, variables: [code] });
      return true;
    } catch (e) {
      if (e instanceof ProviderError) return false;
      throw e;
    }
  }
}
