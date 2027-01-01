import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Notice } from "../../../../../components/leads/notice";
import { DraftForm } from "../../../../../components/templates/draft-form";
import { Moves } from "../../../../../components/templates/moves";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../../components/ui/margin";
import { StatusText } from "../../../../../components/ui/status-text";
import { baseConfig } from "../../../../../lib/config";
import { fmtDM, fmtTime } from "../../../../../lib/dates";
import { copy } from "../../../../../lib/leads-copy";
import { listTemplates } from "../../../../../lib/messaging-api";
import { api, requireStaff } from "../../../../../lib/session-server";
import { canOpenTemplates, canPublishTemplates, StaffFrame, staffLang } from "../../../../../lib/staff-frame";
import { keptTemplateForm, TPL_FORM_COOKIE, type TemplateFormValues } from "../../../../../lib/template-form";
import { CATEGORY_KEY, CHANNEL_KEY, isAdminText, shownState, STATE_KEY, STATE_TONE, SYSTEM_KEY, TEMPLATES } from "../../../../../lib/templates";
import { errorText, fillName, moveDone, tpl, type TplKey } from "../../../../../lib/templates-copy";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

// One text: what it is, what happened to it, and (for who may) the form to change it or the move to record.
export default async function TemplatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = tpl(lang);
  const c = copy(lang);
  const q = await searchParams;
  const { id } = await params;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const x = (await listTemplates(session)).find((y) => y.id === id);
  if (!x) notFound();

  const admin = roles.includes("ADM");
  const mine = admin || !isAdminText(x.system_use);
  const writes = canOpenTemplates(roles) && mine && (x.state === "draft" || x.state === "rejected");
  const publishes = canPublishTemplates(roles) && mine && x.state !== "rejected";

  const kept = q.error ? keptTemplateForm((await cookies()).get(TPL_FORM_COOKIE)?.value, baseConfig().sessionSecret) : null;
  const typed = kept && kept.id === x.id ? kept : null;
  // A refused save: its words are in the form and not stored yet. Only a save posts the code; a refused move brings back its own fields only.
  const unsaved = writes && typed?.code ? typed : null;
  const row: TemplateFormValues = {
    id: x.id, code: x.code, name: x.name, channel: x.channel, language: x.language, category: x.category, subject: x.subject ?? "", body: x.body,
    dlt_template_id: x.dlt_template_id ?? "", dlt_header: x.dlt_header ?? "", dlt_category: x.dlt_category ?? "", wa_template_name: x.wa_template_name ?? "",
    wa_approval_status: "", system_use: x.system_use ?? "", active: "", note: "",
  };
  const state = shownState(x);
  const languageName = t(x.language === "hi" ? "hindi" : "english");

  // Why the words are fixed, or nothing when the form is there.
  const fixedWhy: TplKey | null = writes ? null : !mine ? "fixedSystem" : x.state === "submitted" ? "fixedSubmitted" : x.state === "approved" ? "fixedApproved" : x.state === "paused" ? "fixedPaused" : null;
  // What the person who cannot record a move is told.
  const waits: TplKey | null = publishes || !canOpenTemplates(roles) || !mine || x.state === "rejected" ? null : x.state === "draft" && x.channel !== "email" ? "whoSubmits" : "whoRecords";

  const history: { at: string | null; word: "drafted" | "changed" | "submitted" | "approved" | "refused" | "paused"; by: string | null }[] = [
    { at: null, word: "drafted", by: x.created_by_name },
    ...(x.state === "draft" ? [{ at: x.updated_at, word: "changed" as const, by: null }] : []),
    ...(x.submitted_at ? [{ at: x.submitted_at, word: "submitted" as const, by: x.submitted_by_name }] : []),
    ...(x.decided_at && x.state !== "draft" && x.state !== "submitted"
      ? [{ at: x.decided_at, word: x.state === "rejected" ? ("refused" as const) : x.state === "paused" ? ("paused" as const) : ("approved" as const), by: x.decided_by_name }]
      : []),
  ];

  return (
    <StaffFrame session={session} roles={roles} current={TEMPLATES} title={x.name}>
      <PageHeader title={x.name} hideTitleOnPhone />
      <Notice done={moveDone(q.done === "moved_submit" ? `moved_submit_${x.channel}` : q.done, lang)} error={errorText(q.error, lang)} />
      <MarginRow columnClassName="pt-1">
        <a href={TEMPLATES} className="inline-flex min-h-11 items-center font-semibold text-pri hover:underline">{t("back")}</a>
        <p className="text-lead">
          <StatusText tone={STATE_TONE[state]} className="font-semibold">{t(STATE_KEY[state])}</StatusText>
        </p>
        <h2 className="sr-only">{t("usedFor")}</h2>
        <p className="text-body text-mut [overflow-wrap:anywhere]">
          {c(CHANNEL_KEY[x.channel])}, {languageName}. {t(CATEGORY_KEY[x.category])}{x.system_use ? `. ${t(SYSTEM_KEY[x.system_use])}` : ""}. {t("code")} {x.code}.
        </p>
        {x.dlt_template_id ? <p className="text-body [overflow-wrap:anywhere]">{t("dltId")} {x.dlt_template_id}. {t("dltHeader")} {x.dlt_header}.</p> : null}
        {x.wa_template_name && x.state !== "draft" ? <p className="text-body [overflow-wrap:anywhere]">{t("waName")} {x.wa_template_name}.</p> : null}
      </MarginRow>

      {x.state === "rejected" && x.decision_note ? (
        <>
          <MarginHeading>{t("refusedHeading")}</MarginHeading>
          <MarginRow>
            <p className="text-lead [overflow-wrap:anywhere]">{x.decision_note}</p>
          </MarginRow>
        </>
      ) : null}

      <MarginHeading>{t(writes ? "editHeading" : "textHeading")}</MarginHeading>
      <MarginRow columnClassName="pb-2">
        {writes ? (
          <DraftForm
            lang={lang}
            admin={admin}
            documentsAddress={`${baseConfig().appUrl.replace(/\/$/, "")}/account/documents`}
            values={unsaved ?? row}
            error={q.error}
            id={x.id}
            fixed={{ code: x.code, channel: x.channel, language: x.language }}
          />
        ) : (
          <>
            {x.subject ? <p className="text-lead font-semibold" lang={x.language}>{x.subject}</p> : null}
            <p className="whitespace-pre-wrap text-lead [overflow-wrap:anywhere]" lang={x.language}>{x.body}</p>
            {fixedWhy ? <p className="mt-2 text-body text-mut">{t(fixedWhy)}</p> : null}
          </>
        )}
        {waits ? <p className="mt-3 text-body text-mut">{t(waits)}</p> : null}
      </MarginRow>

      {/* Not beside unsaved words: a move decides on the stored text, which this page then does not show. */}
      {publishes && !unsaved ? <Moves lang={lang} template={x} typed={typed} error={q.error} /> : null}

      <MarginHeading>{t("historyHeading")}</MarginHeading>
      {history.map((h) => (
        <MarginRow key={h.word} margin={h.at ? <MarginNote strong={fmtDM(h.at, lang)}>{fmtTime(h.at, lang)}</MarginNote> : null} columnClassName="border-t border-line py-3">
          <p className="text-body">
            {h.word === "drafted" ? fillName(t("drafted"), { name: h.by ?? "" }) : h.by && h.word !== "changed" ? fillName(t(`${h.word}By`), { name: h.by }) : t(h.word)}
          </p>
        </MarginRow>
      ))}
    </StaffFrame>
  );
}
