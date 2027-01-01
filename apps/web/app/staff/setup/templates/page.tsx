import { Notice } from "../../../../components/leads/notice";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { fmtDM } from "../../../../lib/dates";
import { copy } from "../../../../lib/leads-copy";
import { listTemplates, type Template } from "../../../../lib/messaging-api";
import { api, requireStaff } from "../../../../lib/session-server";
import { canOpenTemplates, StaffFrame, staffLang } from "../../../../lib/staff-frame";
import { CHANNEL_KEY, FILTERS, isAdminText, lastStep, shownState, STATE_KEY, STATE_TONE, TEMPLATES, type Filter } from "../../../../lib/templates";
import { errorText, fillName, moveDone, tpl, type TplKey } from "../../../../lib/templates-copy";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const FILTER_KEY: Record<Filter, TplKey> = { draft: "fDraft", submitted: "fSubmitted", approved: "fApproved", rejected: "fRefused" };
const LINK = "inline-flex min-h-11 min-w-11 items-center justify-center";

// The texts the college sends, one group per code with a line per language. The page records what the DLT portal and Meta decided; it
// sends nothing to either.
export default async function Templates({ searchParams }: { searchParams: Promise<{ state?: string; done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = tpl(lang);
  const c = copy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const templates = await listTemplates(session);
  const filter = FILTERS.find((f) => f === q.state);
  const edits = canOpenTemplates(roles);

  const codes = new Map<string, Template[]>();
  for (const x of templates) codes.set(x.code, [...(codes.get(x.code) ?? []), x]);
  const groups = [...codes.values()]
    .map((all) => ({ all: [...all].sort((a, b) => a.language.localeCompare(b.language)), shown: all.filter((x) => !filter || x.state === filter).sort((a, b) => a.language.localeCompare(b.language)) }))
    .filter((g) => g.shown.length > 0)
    .sort((a, b) => (a.all[0] as Template).name.localeCompare((b.all[0] as Template).name));
  const count = (f: Filter): number => templates.filter((x) => x.state === f).length;
  const languageName = (x: Template): string => t(x.language === "hi" ? "hindi" : "english");
  const tab = (on: boolean) => (on ? `${LINK} font-semibold text-pri underline underline-offset-4` : `${LINK} text-ink hover:underline`);

  return (
    <StaffFrame session={session} roles={roles} current={TEMPLATES} title={t("title")}>
      <PageHeader
        title={t("title")}
        hideTitleOnPhone
        actions={edits ? <Button variant="primary" asChild><a href={`${TEMPLATES}/new`}>{t("newTemplate")}</a></Button> : undefined}
      />
      <Notice done={moveDone(q.done, lang)} error={errorText(q.error, lang)} />
      <MarginRow columnClassName="pt-2">
        <p className="text-mut">{t("sub")}</p>
        <nav aria-label={t("narrow")} className="mt-1 flex flex-wrap gap-x-4 text-body">
          <a href={TEMPLATES} aria-current={filter ? undefined : "true"} className={tab(!filter)}>{t("fAll")}<span className="ml-1 text-mut">{templates.length}</span></a>
          {FILTERS.map((f) => (
            <a key={f} href={`${TEMPLATES}?state=${f}`} aria-current={filter === f ? "true" : undefined} className={tab(filter === f)}>
              {t(FILTER_KEY[f])}
              <span className="ml-1 text-mut">{count(f)}</span>
            </a>
          ))}
        </nav>
      </MarginRow>
      {groups.length === 0 ? (
        <MarginRow columnClassName="border-t border-line py-4">
          <p className="text-lead text-mut">{t(templates.length === 0 ? "none" : "noneHere")}</p>
        </MarginRow>
      ) : null}
      {groups.map(({ all, shown }) => {
        const first = all[0] as Template;
        const missing = (["hi", "en"] as const).filter((l) => !all.some((x) => x.language === l));
        const mayTranslate = edits && missing.length === 1 && !filter && (roles.includes("ADM") || !isAdminText(first.system_use));
        return (
          <section key={first.code} aria-label={first.name}>
            <MarginHeading>{first.name}</MarginHeading>
            {shown.map((x) => {
              const state = shownState(x);
              const step = lastStep(x);
              return (
                <MarginRow key={x.id} margin={step.at ? <MarginNote strong={fmtDM(step.at, lang)}>{step.by}</MarginNote> : null} marginClassName="pt-2.5" columnClassName="border-t border-line">
                  <a href={`${TEMPLATES}/${x.id}`} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-body text-ink hover:underline">
                    <span className="sr-only">{x.name}, </span>
                    <span>{c(CHANNEL_KEY[x.channel])}, {languageName(x)}</span>
                    <StatusText tone={STATE_TONE[state]} className="font-semibold">{t(STATE_KEY[state])}</StatusText>
                    {x.channel === "sms" && x.state === "approved" && x.dlt_template_id ? (
                      <span className="basis-full text-note text-mut [overflow-wrap:anywhere]">{t("dltId")} {x.dlt_template_id}. {t("dltHeader")} {x.dlt_header}.</span>
                    ) : null}
                  </a>
                </MarginRow>
              );
            })}
            {mayTranslate ? (
              <MarginRow>
                <a
                  href={`${TEMPLATES}/new?from=${first.id}&language=${missing[0]}`}
                  aria-label={fillName(t(missing[0] === "hi" ? "addHiFor" : "addEnFor"), { name: first.name })}
                  className={`${LINK} justify-start font-semibold text-pri hover:underline`}
                >
                  {t(missing[0] === "hi" ? "addHi" : "addEn")}
                </a>
              </MarginRow>
            ) : null}
          </section>
        );
      })}
    </StaffFrame>
  );
}
