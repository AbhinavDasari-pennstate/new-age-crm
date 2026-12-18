import { normalisePhone } from "./otp-policy";
import type { SmsGateway } from "./ports";

// Indian SMS needs a DLT-registered sender id and template (TRAI). The operator rejects a message whose template
// id is not registered or whose text differs from the registered text, so this sender builds the text from the
// registered template and will not exist without a template id.
export class OtpSmsSender {
  private readonly cfg: { gateway: SmsGateway; senderId: string; templateId: string; templateText: string };

  constructor(cfg: { gateway: SmsGateway; senderId: string; templateId: string; templateText: string }) {
    if (!cfg.templateId.trim()) throw new Error("A DLT template id is required to send an OTP");
    if (!cfg.senderId.trim()) throw new Error("A DLT sender id is required to send an OTP");
    if (!cfg.templateText.trim()) throw new Error("The registered template text is required to send an OTP");
    if (cfg.templateText.split("{#var#}").length !== 2) throw new Error("The registered template must hold exactly one {#var#}");
    this.cfg = cfg;
  }

  async sendOtp(to: string, code: string): Promise<{ id: string }> {
    if (!/^\d{4,8}$/.test(code)) throw new Error("The code must be 4 to 8 digits");
    if (normalisePhone(to) !== to) throw new Error("The number must be an Indian mobile number in +91 form");
    return this.cfg.gateway.send({
      to,
      senderId: this.cfg.senderId,
      templateId: this.cfg.templateId,
      text: this.cfg.templateText.replace("{#var#}", code),
    });
  }
}
