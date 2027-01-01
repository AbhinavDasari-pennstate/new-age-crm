import { SelectField } from "../../lib/select-field";
import { TextareaField } from "../../lib/textarea-field";
import { copy } from "../../lib/leads-copy";
import type { Lang } from "../../lib/messages";
import type { Template } from "../../lib/messaging-api";
import type { TemplateFormValues } from "../../lib/template-form";
import { ACTION, CATEGORY_KEY, CHANNEL_KEY, SYSTEM_KEY, isAdminText } from "../../lib/templates";
import { errorText, fillName, tpl } from "../../lib/templates-copy";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

// The draft form of a text. It saves a draft for everybody: no DLT id, no approval, no switching on. With fixed set the code, channel,
// name and use are already decided (a second language of the same code, or an edit): they are shown, and posted unchanged.
const BODY_CODES = ["tpl_body", "tpl_needs_resume", "tpl_resume_only", "needs_reference", "needs_withdraw_link", "withdraw_link_not_allowed", "bad_words"];

export function DraftForm({ lang, admin, documentsAddress, values: v, error, id, fixed, from }: {
  lang: Lang;
  admin: boolean;
  documentsAddress: string;
  values: TemplateFormValues;
  error?: string;
  /** The text being changed, if any. */
  id?: string;
  /** What is already decided: on an edit the code, channel and language; for a translation the code, channel, name, category and use too. */
  fixed?: { code: string; channel: Template["channel"]; language: Template["language"]; translating?: { name: string; category: Template["category"]; system: Template["system_use"] } };
  /** The text in the other language, to translate from. */
  from?: Template;
}) {
  const t = tpl(lang);
  const c = copy(lang);
  const said = (...codes: string[]): string | undefined => (error && codes.includes(error) ? (errorText(error, lang) ?? undefined) : undefined);
  const language = fixed?.language ?? v.language;
  const channel = fixed?.channel ?? null;
  const decided = fixed?.translating;
  const languageName = (l: string): string => t(l === "hi" ? "hindi" : "english");
  return (
    <form method="post" action={ACTION} className="grid max-w-2xl gap-4">
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {from ? <input type="hidden" name="from" value={from.id} /> : null}
      {/* A header or Meta name already on the text stays: they are given again when it is approved. */}
      <input type="hidden" name="dlt_header" value={v.dlt_header} />
      <input type="hidden" name="wa_template_name" value={v.wa_template_name} />
      {fixed ? (
        <>
          <input type="hidden" name="code" value={fixed.code} />
          <input type="hidden" name="channel" value={fixed.channel} />
          <input type="hidden" name="language" value={fixed.language} />
          <p className="text-note text-mut [overflow-wrap:anywhere]">
            {t("code")} <span className="font-semibold text-ink">{fixed.code}</span>. {c(CHANNEL_KEY[fixed.channel])}, {languageName(fixed.language)}. {t("codeFixed")}
          </p>
        </>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t("code")} hint={t("codeHint")} name="code" defaultValue={v.code} required pattern="[a-z][a-z0-9_]{0,40}" autoComplete="off" error={said("tpl_code", "tpl_duplicate")} className="sm:col-span-2" />
          <SelectField label={t("channel")} name="channel" defaultValue={v.channel}>
            {(Object.keys(CHANNEL_KEY) as Template["channel"][]).map((k) => <option key={k} value={k}>{c(CHANNEL_KEY[k])}</option>)}
          </SelectField>
          <SelectField label={t("language")} name="language" defaultValue={v.language}>
            <option value="en">{t("english")}</option>
            <option value="hi">{t("hindi")}</option>
          </SelectField>
        </div>
      )}
      {decided ? (
        <>
          <input type="hidden" name="name" value={decided.name} />
          <input type="hidden" name="category" value={decided.category} />
          <input type="hidden" name="system_use" value={decided.system ?? ""} />
          <p className="text-note text-mut">
            <span className="font-semibold text-ink">{decided.name}</span>. {t(CATEGORY_KEY[decided.category])}
            {decided.system ? `. ${t(SYSTEM_KEY[decided.system])}` : ""}
          </p>
        </>
      ) : (
        <>
          <Input label={t("name")} name="name" defaultValue={v.name} required maxLength={80} error={said("tpl_name")} />
          <SelectField label={t("category")} hint={t("categoryHint")} name="category" defaultValue={v.category}>
            {(Object.keys(CATEGORY_KEY) as Template["category"][]).map((k) => <option key={k} value={k}>{t(CATEGORY_KEY[k])}</option>)}
          </SelectField>
        </>
      )}
      {!channel || channel === "email" ? <Input label={t("subject")} name="subject" defaultValue={v.subject} maxLength={200} error={said("tpl_subject")} lang={language || lang} /> : null}
      {from ? (
        <div className="border-l-2 border-line pl-3">
          <p className="text-note font-semibold text-mut">{fillName(t("fromText"), { language: languageName(from.language) })}</p>
          {from.subject ? <p className="text-body font-semibold" lang={from.language}>{from.subject}</p> : null}
          <p className="whitespace-pre-wrap text-body [overflow-wrap:anywhere]" lang={from.language}>{from.body}</p>
        </div>
      ) : null}
      <TextareaField label={t("body")} hint={t("bodyHint")} name="body" defaultValue={v.body} required maxLength={1600} rows={5} lang={language || lang} error={said(...BODY_CODES)} />
      {/* Said only when that use is chosen; CSS alone, the form needs no script. */}
      <p className={decided ? (decided.system === "draft_reminder" || decided.system === "fee_reminder" ? "text-note text-mut" : "hidden") : "hidden text-note text-mut [form:has(option[value$=reminder]:checked)_&]:block"}>{t("resumeHint")}</p>
      {decided ? null : (
        <SelectField label={t("system")} name="system_use" defaultValue={v.system_use} error={said("tpl_system")}>
          <option value="">{t("sysNone")}</option>
          {(Object.keys(SYSTEM_KEY) as NonNullable<Template["system_use"]>[]).filter((k) => admin || !isAdminText(k)).map((k) => <option key={k} value={k}>{t(SYSTEM_KEY[k])}</option>)}
        </SelectField>
      )}
      <p className={decided ? (decided.system === "seat_lost" ? "text-note text-mut" : "hidden") : "hidden text-note text-mut [form:has(option[value=seat_lost]:checked)_&]:block"}>{t("seatLostHint")}</p>
      <p className={decided ? (decided.system === "document_deficiency" ? "min-w-0 text-note text-mut [overflow-wrap:anywhere]" : "hidden") : "hidden min-w-0 text-note text-mut [overflow-wrap:anywhere] [form:has(option[value$=deficiency]:checked)_&]:block"}>
        {t("documentsHint")} <span className="font-semibold text-ink">{documentsAddress}</span>
      </p>
      <div>
        <Button type="submit" variant="primary">{t("saveDraft")}</Button>
      </div>
    </form>
  );
}
