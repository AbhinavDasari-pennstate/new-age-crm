import { cookies } from "next/headers";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextArea, TextBox } from "../../../../components/leads/field";
import { Button } from "../../../../components/ui/button";
import { Icon } from "../../../../components/ui/icon";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { baseConfig } from "../../../../lib/config";
import { copy, doneNotice, errorNotice, type CopyKey } from "../../../../lib/leads-copy";
import { listTemplates, type Template } from "../../../../lib/messaging-api";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";
import { keptTemplateForm, TPL_FORM_COOKIE, type TemplateFormValues } from "../../../../lib/template-form";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const CHANNELS: { code: Template["channel"]; label: CopyKey }[] = [{ code: "sms", label: "kSms" }, { code: "whatsapp", label: "kWhatsapp" }, { code: "email", label: "kEmail" }];
const CATEGORY: Record<Template["category"], CopyKey> = { utility: "catUtility", marketing: "catMarketing", authentication: "catAuthentication" };
const DLT: Record<NonNullable<Template["dlt_category"]>, CopyKey> = { promotional: "dltPromotional", service_implicit: "dltServiceImplicit", service_explicit: "dltServiceExplicit", transactional: "dltTransactional" };
const WA: Record<NonNullable<Template["wa_approval_status"]>, CopyKey> = { draft: "waDraft", submitted: "waSubmitted", approved: "waApproved", rejected: "waRejected", paused: "waPaused" };

// The plain fields of a template, for the administrator (the full Templates and DLT manager is a later milestone). The page does not
// call any provider: it records what the provider's own portal said.
export default async function Templates({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = copy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const templates = await listTemplates(session);

  // A refused save comes back with what was typed (a short sealed cookie, this page only). The form it was typed in opens, filled; the refusal
  // is said at the top of the page, where a phone shows it without scrolling, and names the field.
  const kept = q.error ? keptTemplateForm((await cookies()).get(TPL_FORM_COOKIE)?.value, baseConfig().sessionSecret) : null;
  const keptFor = (t?: Template): TemplateFormValues | null => (kept && kept.id === (t?.id ?? "") && (!t || templates.some((x) => x.id === t.id)) ? kept : null);
  const valuesOf = (t?: Template): TemplateFormValues =>
    keptFor(t) ?? {
      id: t?.id ?? "", code: t?.code ?? "", name: t?.name ?? "", channel: t?.channel ?? "sms", language: t?.language ?? "en", category: t?.category ?? "utility", subject: t?.subject ?? "", body: t?.body ?? "",
      dlt_template_id: t?.dlt_template_id ?? "", dlt_header: t?.dlt_header ?? "", dlt_category: t?.dlt_category ?? "", wa_template_name: t?.wa_template_name ?? "",
      wa_approval_status: t?.wa_approval_status ?? "draft", system_use: t?.system_use ?? "", active: (t?.active ?? true) ? "1" : "",
    };
  // What the college pastes into its message about documents.
  const documentsAddress = `${baseConfig().appUrl.replace(/\/$/, "")}/account/documents`;
  const refusal = errorNotice(q.error, lang);
  const formOpen = (t?: Template): boolean => keptFor(t) !== null;

  // An edit shows only its own channel's fields (the others are never saved); a new template shows all, as its channel is chosen in the form.
  const TemplateForm = ({ t }: { t?: Template }) => {
    const v = valuesOf(t);
    const only = t?.channel;
    return (
      <form method="post" action="/staff/setup/templates/action" className="grid gap-3 sm:grid-cols-2">
        {t ? <input type="hidden" name="id" value={t.id} /> : null}
        <TextBox label={c("tplCode")} hint={t ? c("tplFixed") : undefined} name="code" defaultValue={v.code} required readOnly={Boolean(t)} pattern="[a-z][a-z0-9_]{0,40}" />
        <TextBox label={c("tplName")} name="name" defaultValue={v.name} required maxLength={80} />
        <Pick label={c("tplChannel")} name="channel" defaultValue={v.channel}>
          {CHANNELS.map((x) => (
            <option key={x.code} value={x.code} disabled={Boolean(t) && t?.channel !== x.code}>{c(x.label)}</option>
          ))}
        </Pick>
        <Pick label={c("tplLanguage")} name="language" defaultValue={v.language}>
          <option value="en" disabled={Boolean(t) && t?.language !== "en"}>{c("tplEnglish")}</option>
          <option value="hi" disabled={Boolean(t) && t?.language !== "hi"}>{c("tplHindi")}</option>
        </Pick>
        <Pick label={c("tplCategory")} hint={c("tplCategoryHint")} name="category" defaultValue={v.category} className="sm:col-span-2">
          {(Object.keys(CATEGORY) as Template["category"][]).map((k) => (
            <option key={k} value={k}>{c(CATEGORY[k])}</option>
          ))}
        </Pick>
        {!only || only === "email" ? <TextBox label={c("tplSubject")} name="subject" defaultValue={v.subject} maxLength={200} className="sm:col-span-2" /> : null}
        <TextArea label={c("tplBody")} hint={c("tplBodyHint")} name="body" defaultValue={v.body} required maxLength={1600} className="sm:col-span-2" lang={v.language || lang} />
        {/* Said only when the reminder is the chosen use; CSS alone, the form needs no script. */}
        <p className="hidden text-note text-mut [form:has(option[value$=reminder]:checked)_&]:block sm:col-span-2">{c("tplResumeHint")}</p>
        {!only || only === "sms" ? (
          <>
            <TextBox label={c("tplDltId")} name="dlt_template_id" defaultValue={v.dlt_template_id} inputMode="numeric" pattern="[0-9]{10,25}" autoComplete="off" />
            <TextBox label={c("tplDltHeader")} name="dlt_header" defaultValue={v.dlt_header} pattern="[A-Za-z0-9]{3,11}" autoComplete="off" />
            <Pick label={c("tplDltClass")} name="dlt_category" defaultValue={v.dlt_category}>
              <option value="">-</option>
              {(Object.keys(DLT) as NonNullable<Template["dlt_category"]>[]).map((k) => (
                <option key={k} value={k}>{c(DLT[k])}</option>
              ))}
            </Pick>
          </>
        ) : null}
        {!only || only === "whatsapp" ? (
          <>
            <TextBox label={c("tplWaName")} name="wa_template_name" defaultValue={v.wa_template_name} pattern="[a-z][a-z0-9_]{0,100}" autoComplete="off" />
            <Pick label={c("tplWaStatus")} name="wa_approval_status" defaultValue={v.wa_approval_status || "draft"}>
              {(Object.keys(WA) as NonNullable<Template["wa_approval_status"]>[]).map((k) => (
                <option key={k} value={k}>{c(WA[k])}</option>
              ))}
            </Pick>
          </>
        ) : null}
        <Pick label={c("tplSystem")} name="system_use" defaultValue={v.system_use}>
          <option value="">{c("sysNone")}</option>
          <option value="unknown_sender_reply">{c("sysUnknown")}</option>
          <option value="otp_fallback">{c("sysOtp")}</option>
          <option value="breach_notice">{c("sysBreach")}</option>
          <option value="draft_reminder">{c("sysDraft")}</option>
          <option value="document_deficiency">{c("sysDocuments")}</option>
          <option value="fee_reminder">{c("sysFee")}</option>
        </Pick>
        <label className="flex min-h-11 items-end gap-2 pb-2 text-body">
          <input type="checkbox" name="active" value="1" defaultChecked={v.active === "1"} className="size-5" />
          {c("tplActive")}
        </label>
        {/* Said only when that use is chosen; CSS alone, the form needs no script. */}
        <p className="hidden min-w-0 text-note text-mut [overflow-wrap:anywhere] [form:has(option[value$=deficiency]:checked)_&]:block sm:col-span-2">
          {c("tplDocumentsHint")} <span className="font-semibold text-ink">{documentsAddress}</span>
        </p>
        <div className="sm:col-span-2">
          <Button type="submit">{t ? c("tplSave") : c("tplAdd")}</Button>
        </div>
      </form>
    );
  };

  return (
    <StaffFrame session={session} roles={roles} current="/staff/setup/templates" title={c("tplTitle")}>
      <PageHeader title={c("tplTitle")} hideTitleOnPhone />
      <Notice done={doneNotice(q.done, lang)} error={refusal} />
      <MarginHeading count={templates.length}>{c("tplAll")}</MarginHeading>
      <MarginRow columnClassName="pb-3">
        <p className="text-mut">{c("tplSub")}</p>
        {templates.length === 0 ? <p className="mt-2 text-lead text-mut">{c("tplNone")}</p> : null}
      </MarginRow>
      {templates.map((t) => (
        <MarginRow key={t.id} columnClassName="border-t border-line py-3">
          <details className="group" open={formOpen(t)}>
            <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-serif text-name font-semibold">{t.name}</span>
              <span className="text-note text-mut">{c(CHANNELS.find((x) => x.code === t.channel)?.label ?? "kSms")}, {c(t.language === "hi" ? "tplHindi" : "tplEnglish")}, {t.variable_count} {c(t.variable_count === 1 ? "tplValue1" : "tplValues")}</span>
              {!t.active ? <StatusText tone="muted">{c("tplOff")}</StatusText> : null}
              <StatusText tone={t.registered ? "ok" : "warn"}>{t.registered ? c("tplReady") : c("tplNotReady")}</StatusText>
              <Icon name="chevron" className="ml-auto text-mut transition-transform group-open:rotate-90" />
            </summary>
            <div className="pt-3">
              <TemplateForm t={t} />
            </div>
          </details>
        </MarginRow>
      ))}
      <MarginRow columnClassName="border-t border-line py-3">
        <details open={formOpen()}>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-pri">{c("tplAdd")}</summary>
          <div className="pt-3">
            <TemplateForm />
          </div>
        </details>
      </MarginRow>
    </StaffFrame>
  );
}
