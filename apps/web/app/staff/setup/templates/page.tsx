import { Notice } from "../../../../components/leads/notice";
import { Pick, TextArea, TextBox } from "../../../../components/leads/field";
import { Button } from "../../../../components/ui/button";
import { Icon } from "../../../../components/ui/icon";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { copy, doneNotice, errorNotice, type CopyKey } from "../../../../lib/leads-copy";
import { listTemplates, type Template } from "../../../../lib/messaging-api";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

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

  const TemplateForm = ({ t }: { t?: Template }) => (
    <form method="post" action="/staff/setup/templates/action" className="grid gap-3 sm:grid-cols-2">
      {t ? <input type="hidden" name="id" value={t.id} /> : null}
      <TextBox label={c("tplCode")} hint={t ? c("tplFixed") : undefined} name="code" defaultValue={t?.code ?? ""} required readOnly={Boolean(t)} pattern="[a-z][a-z0-9_]{0,40}" />
      <TextBox label={c("tplName")} name="name" defaultValue={t?.name ?? ""} required maxLength={80} />
      <Pick label={c("tplChannel")} name="channel" defaultValue={t?.channel ?? "sms"}>
        {CHANNELS.map((x) => (
          <option key={x.code} value={x.code} disabled={Boolean(t) && t?.channel !== x.code}>{c(x.label)}</option>
        ))}
      </Pick>
      <Pick label={c("tplLanguage")} name="language" defaultValue={t?.language ?? "en"}>
        <option value="en" disabled={Boolean(t) && t?.language !== "en"}>English</option>
        <option value="hi" disabled={Boolean(t) && t?.language !== "hi"}>हिन्दी</option>
      </Pick>
      <Pick label={c("tplCategory")} name="category" defaultValue={t?.category ?? "utility"} className="sm:col-span-2">
        {(Object.keys(CATEGORY) as Template["category"][]).map((k) => (
          <option key={k} value={k}>{c(CATEGORY[k])}</option>
        ))}
      </Pick>
      <TextBox label={c("tplSubject")} name="subject" defaultValue={t?.subject ?? ""} maxLength={200} className="sm:col-span-2" />
      <TextArea label={c("tplBody")} hint={c("tplBodyHint")} name="body" defaultValue={t?.body ?? ""} required maxLength={1600} className="sm:col-span-2" lang={t?.language ?? lang} />
      <TextBox label={c("tplDltId")} name="dlt_template_id" defaultValue={t?.dlt_template_id ?? ""} inputMode="numeric" pattern="[0-9]{10,25}" autoComplete="off" />
      <TextBox label={c("tplDltHeader")} name="dlt_header" defaultValue={t?.dlt_header ?? ""} pattern="[A-Za-z0-9]{3,11}" autoComplete="off" />
      <Pick label={c("tplDltClass")} name="dlt_category" defaultValue={t?.dlt_category ?? ""}>
        <option value="">-</option>
        {(Object.keys(DLT) as NonNullable<Template["dlt_category"]>[]).map((k) => (
          <option key={k} value={k}>{c(DLT[k])}</option>
        ))}
      </Pick>
      <TextBox label={c("tplWaName")} name="wa_template_name" defaultValue={t?.wa_template_name ?? ""} pattern="[a-z][a-z0-9_]{0,100}" autoComplete="off" />
      <Pick label={c("tplWaStatus")} name="wa_approval_status" defaultValue={t?.wa_approval_status ?? "draft"}>
        {(Object.keys(WA) as NonNullable<Template["wa_approval_status"]>[]).map((k) => (
          <option key={k} value={k}>{c(WA[k])}</option>
        ))}
      </Pick>
      <Pick label={c("tplSystem")} name="system_use" defaultValue={t?.system_use ?? ""}>
        <option value="">{c("sysNone")}</option>
        <option value="unknown_sender_reply">{c("sysUnknown")}</option>
        <option value="otp_fallback">{c("sysOtp")}</option>
      </Pick>
      <label className="flex min-h-11 items-end gap-2 pb-2 text-body">
        <input type="checkbox" name="active" value="1" defaultChecked={t?.active ?? true} className="size-5" />
        {c("tplActive")}
      </label>
      <div className="sm:col-span-2">
        <Button type="submit">{t ? c("tplSave") : c("tplAdd")}</Button>
      </div>
    </form>
  );

  return (
    <StaffFrame session={session} roles={roles} current="/staff/setup/templates" title={c("tplTitle")}>
      <PageHeader title={c("tplTitle")} hideTitleOnPhone />
      <Notice done={doneNotice(q.done, lang)} error={errorNotice(q.error, lang)} />
      <MarginHeading count={templates.length}>{c("tplTitle")}</MarginHeading>
      <MarginRow columnClassName="pb-3">
        <p className="text-mut">{c("tplSub")}</p>
        {templates.length === 0 ? <p className="mt-2 text-lead text-mut">{c("tplNone")}</p> : null}
      </MarginRow>
      {templates.map((t) => (
        <MarginRow key={t.id} columnClassName="border-t border-line py-3">
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-serif text-name font-semibold">{t.name}</span>
              <span className="text-note text-mut">{c(CHANNELS.find((x) => x.code === t.channel)?.label ?? "kSms")}, {t.language === "hi" ? "हिन्दी" : "English"}, {t.variable_count} {c("tplValues")}</span>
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
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-pri">{c("tplAdd")}</summary>
          <div className="pt-3">
            <TemplateForm />
          </div>
        </details>
      </MarginRow>
    </StaffFrame>
  );
}
