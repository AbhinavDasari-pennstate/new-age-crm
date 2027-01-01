import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Notice } from "../../../../../components/leads/notice";
import { DraftForm } from "../../../../../components/templates/draft-form";
import { MarginRow, PageHeader } from "../../../../../components/ui/margin";
import { baseConfig } from "../../../../../lib/config";
import { listTemplates } from "../../../../../lib/messaging-api";
import { api, requireStaff } from "../../../../../lib/session-server";
import { canOpenTemplates, StaffFrame, staffLang } from "../../../../../lib/staff-frame";
import { keptTemplateForm, TPL_FORM_COOKIE, TPL_FORM_FIELDS, type TemplateFormValues } from "../../../../../lib/template-form";
import { isAdminText, TEMPLATES } from "../../../../../lib/templates";
import { errorText, tpl } from "../../../../../lib/templates-copy";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

// A new draft. With ?from and ?language it is the other language of an existing code: everything but the words is already decided.
export default async function NewTemplate({ searchParams }: { searchParams: Promise<{ from?: string; language?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = tpl(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  if (!canOpenTemplates(roles)) redirect(TEMPLATES);
  const admin = roles.includes("ADM");

  let from;
  const language = q.language === "en" ? "en" : "hi";
  if (q.from) {
    const templates = await listTemplates(session);
    from = templates.find((x) => x.id === q.from);
    if (!from) redirect(`${TEMPLATES}?error=not_found`);
    const there = templates.find((x) => x.code === from!.code && x.language === language);
    if (there) redirect(`${TEMPLATES}/${there.id}`);
    if (!admin && isAdminText(from.system_use)) redirect(`${TEMPLATES}/${from.id}`);
  }

  // A refused save comes back with what was typed (a short sealed cookie, these pages only).
  const kept = q.error ? keptTemplateForm((await cookies()).get(TPL_FORM_COOKIE)?.value, baseConfig().sessionSecret) : null;
  const blank = Object.fromEntries(TPL_FORM_FIELDS.map((k) => [k, ""])) as TemplateFormValues;
  const values: TemplateFormValues = kept && kept.id === "" && (!from || kept.code === from.code) ? kept : { ...blank, channel: "sms", language: "en", category: "utility" };

  const title = t(from ? (language === "hi" ? "hiVersion" : "enVersion") : "newTemplate");
  return (
    <StaffFrame session={session} roles={roles} current={TEMPLATES} title={title}>
      <PageHeader title={title} hideTitleOnPhone />
      <Notice error={errorText(q.error, lang)} />
      <MarginRow>
        <a href={TEMPLATES} className="inline-flex min-h-11 items-center font-semibold text-pri hover:underline">{t("back")}</a>
      </MarginRow>
      <MarginRow columnClassName="pt-2">
        <DraftForm
          lang={lang}
          admin={admin}
          documentsAddress={`${baseConfig().appUrl.replace(/\/$/, "")}/account/documents`}
          values={values}
          error={q.error}
          from={from}
          fixed={from ? { code: from.code, channel: from.channel, language, translating: { name: from.name, category: from.category, system: from.system_use } } : undefined}
        />
      </MarginRow>
    </StaffFrame>
  );
}
