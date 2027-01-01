import { SelectField } from "../../lib/select-field";
import type { Lang } from "../../lib/messages";
import type { Template } from "../../lib/messaging-api";
import type { TemplateFormValues } from "../../lib/template-form";
import { ACTION } from "../../lib/templates";
import { errorText, tpl, type TplKey } from "../../lib/templates-copy";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { MarginHeading, MarginRow } from "../ui/margin";

// The moves the state of a text allows, each its own small form that carries updated_at as "seen", so a text changed since is not decided
// on. Nothing here is sent to a portal or to Meta: the person records what they did there.
const DLT: Record<NonNullable<Template["dlt_category"]>, TplKey> = { promotional: "dltPromotional", service_implicit: "dltServiceImplicit", service_explicit: "dltServiceExplicit", transactional: "dltTransactional" };

export function Moves({ lang, template: x, typed, error }: { lang: Lang; template: Template; typed: TemplateFormValues | null; error?: string }) {
  const t = tpl(lang);
  const said = (...codes: string[]): string | undefined => (error && codes.includes(error) ? (errorText(error, lang) ?? undefined) : undefined);
  const form = (move: string, label: TplKey, children?: React.ReactNode) => (
    <form method="post" action={ACTION} className="grid max-w-2xl gap-3 border-t border-line py-3">
      <input type="hidden" name="id" value={x.id} />
      <input type="hidden" name="seen" value={x.updated_at} />
      <input type="hidden" name="move" value={move} />
      {children}
      <div>
        <Button type="submit" wrap variant={move === "submit" || (move === "approve" && (x.state !== "draft" || x.channel === "email")) ? "primary" : "secondary"}>{t(label)}</Button>
      </div>
    </form>
  );
  const approve = (label: TplKey) =>
    form(
      "approve",
      label,
      x.channel === "sms" ? (
        <>
          <Input label={t("dltTemplateId")} name="dlt_template_id" defaultValue={typed?.dlt_template_id ?? x.dlt_template_id ?? ""} inputMode="numeric" autoComplete="off" error={said("tpl_dlt_id")} />
          <Input label={t("dltSender")} name="dlt_header" defaultValue={typed?.dlt_header || x.dlt_header || ""} autoComplete="off" error={said("tpl_dlt_header")} />
          <SelectField label={t("dltClass")} name="dlt_category" defaultValue={typed?.dlt_category || x.dlt_category || ""} error={said("tpl_dlt_class", "tpl_dlt_class_missing")}>
            <option value="">{t("choose")}</option>
            {(Object.keys(DLT) as NonNullable<Template["dlt_category"]>[]).filter((k) => (k === "promotional") === (x.category === "marketing")).map((k) => <option key={k} value={k}>{t(DLT[k])}</option>)}
          </SelectField>
        </>
      ) : x.channel === "whatsapp" ? (
        <Input label={t("waTemplateName")} name="wa_template_name" defaultValue={typed?.wa_template_name || x.wa_template_name || ""} autoComplete="off" error={said("tpl_wa_name")} />
      ) : undefined,
    );
  const approveKey: TplKey = x.channel === "sms" ? "approveSms" : x.channel === "whatsapp" ? "approveWa" : "approveEmail";
  const s = x.state;
  return (
    <>
      <MarginHeading>{t(s === "approved" || (s === "draft" && x.channel === "email") ? "changeHeading" : "moveHeading")}</MarginHeading>
      <MarginRow>
        {s === "draft" && x.channel !== "email" ? form("submit", x.channel === "sms" ? "submitDlt" : "submitMeta") : null}
        {s === "draft" || s === "submitted" || s === "paused" ? approve(approveKey) : null}
        {s === "submitted"
          ? form("reject", "reject", <Input label={t("note")} name="note" defaultValue={typed?.note ?? ""} maxLength={300} autoComplete="off" error={said("note_required")} />)
          : null}
        {s === "approved" && x.channel === "whatsapp" ? form("pause", "pause") : null}
        {s === "approved" ? form(x.active ? "off" : "on", x.active ? "off" : "on") : null}
        {s === "submitted" || s === "approved" || s === "paused" ? form("reopen", "reopen") : null}
      </MarginRow>
    </>
  );
}
