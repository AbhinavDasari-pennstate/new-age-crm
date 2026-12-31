import { Pick } from "../../../components/leads/field";
import { Notice } from "../../../components/leads/notice";
import { Button } from "../../../components/ui/button";
import { Figures, type Figure } from "../../../components/ui/figures";
import { MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { fmtCount } from "../../../lib/count";
import { fmtDM } from "../../../lib/dates";
import type { Lang } from "../../../lib/messages";
import { spanText, UUID, type Queue, type QueueRow, type Summary } from "../../../lib/scrutiny";
import { noticeLines, st } from "../../../lib/scrutiny-copy";
import { aalOf, api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
type Who = { kind: string; roles?: string[] };
type Q = Record<string, string | string[] | undefined>;
const LINK = "inline-flex min-h-11 min-w-11 items-center justify-center";

const href = (show: string, programme: string, page = 1): string => {
  const p = new URLSearchParams();
  if (show === "waiting") p.set("show", show);
  if (programme) p.set("programme_id", programme);
  if (page > 1) p.set("page", String(page));
  return p.size ? `/staff/scrutiny?${p}` : "/staff/scrutiny";
};

export default async function ScrutinyQueue({ searchParams }: { searchParams: Promise<Q> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = st(lang);
  const q = await searchParams;
  const one = (k: string): string => (typeof q[k] === "string" ? (q[k] as string) : "");
  const show = one("show") === "waiting" ? "waiting" : "queue";
  const programme = UUID.test(one("programme_id")) ? one("programme_id") : "";
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(one("page"))) || 1));
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const title = t("title");

  const refusal = (code: string) => (
    <StaffFrame session={session} roles={roles} current="/staff/scrutiny" title={title}>
      <PageHeader title={title} hideTitleOnPhone />
      <MarginRow columnClassName="pt-2">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{t(code === "mfa_required" ? "unfinished" : "noAccess")}</StatusText>
        </p>
        {code === "mfa_required" ? <a href="/staff/mfa" className={`${LINK} font-semibold text-pri underline underline-offset-4`}>{t("finishStep")}</a> : null}
      </MarginRow>
    </StaffFrame>
  );
  if (who.kind === "staff" && aalOf(session) !== "aal2") return refusal("mfa_required");

  const [summary, list] = await Promise.all([
    api<Summary>(session, "scrutiny_summary"),
    api<Queue>(session, "scrutiny_queue", { p_filters: { show, ...(programme ? { programme_id: programme } : {}) }, p_limit: PAGE_SIZE, p_offset: (page - 1) * PAGE_SIZE }),
  ]);
  if (!summary.granted || !list.granted) return refusal((!summary.granted ? summary : (list as { code: string })).code);

  const span = (minutes: number | null) => (minutes === null ? t("noneYet") : spanText(minutes, lang));
  const figures: Figure[] = [
    { value: summary.in_queue, label: t("inQueue"), href: "/staff/scrutiny" },
    { value: summary.oldest_hours === null ? t("noneWaiting") : span(summary.oldest_hours * 60), label: t("oldestFigure") },
    { value: summary.verified_today, label: t("verifiedToday") },
    { value: summary.deficiencies_today, label: t("askedToday") },
    { value: span(summary.median_minutes), label: t("median") },
  ];
  // The oldest of what is being looked at: of one programme when the list is filtered to it.
  const oldest = show === "queue" && page === 1 && list.rows[0] ? list.rows[0].id : programme ? null : summary.oldest_id;
  const lines = noticeLines(lang, one);
  const tab = (on: boolean) => (on ? `${LINK} font-semibold text-pri underline underline-offset-4` : `${LINK} text-ink hover:underline`);
  const empty = programme ? "emptyFiltered" : show === "waiting" ? "emptyWaiting" : one("last") === "1" ? "lastDone" : "emptyQueue";

  return (
    <StaffFrame session={session} roles={roles} current="/staff/scrutiny" title={title}>
      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="xl:col-start-1 xl:row-start-1">
          <PageHeader
            title={title}
            hideTitleOnPhone
            actions={
              oldest ? (
                <Button variant="primary" asChild>
                  <a href={`/staff/scrutiny/${oldest}`}>{t("start")}</a>
                </Button>
              ) : null
            }
          />
          <Notice done={lines.done} error={lines.error} />

          <MarginRow columnClassName="pt-1">
            <nav aria-label={t("lists")} className="flex flex-wrap gap-x-4 text-body">
              {(["queue", "waiting"] as const).map((v) => (
                <a key={v} href={href(v, programme)} aria-current={show === v ? "true" : undefined} className={tab(show === v)}>
                  {t(v === "queue" ? "inQueue" : "waiting")}
                  <span className="ml-1 text-mut">{fmtCount(v === "queue" ? summary.in_queue : summary.waiting)}</span>
                </a>
              ))}
            </nav>
          </MarginRow>

          {/* With one programme there is nothing to choose between. */}
          {summary.programmes.length > 1 ? (
            <MarginRow columnClassName="pt-1 pb-3">
              <form method="get" action="/staff/scrutiny" className="flex items-end gap-2 sm:max-w-md">
                {show === "waiting" ? <input type="hidden" name="show" value="waiting" /> : null}
                <Pick label={t("programme")} name="programme_id" defaultValue={programme} className="min-w-0 flex-1">
                  <option value="">{t("any")}</option>
                  {summary.programmes.map((p) => (
                    <option key={p.id} value={p.id}>{p.name[lang]}</option>
                  ))}
                </Pick>
                <Button type="submit">{t("show")}</Button>
              </form>
            </MarginRow>
          ) : null}

          {list.rows.length === 0 ? (
            <MarginRow columnClassName="py-6">
              <p className="text-lead text-mut">{t(empty)}</p>
            </MarginRow>
          ) : (
            <ul>
              {list.rows.map((row) => (
                <Line key={row.id} row={row} lang={lang} />
              ))}
            </ul>
          )}

          {list.total > PAGE_SIZE ? (
            <MarginRow columnClassName="flex flex-wrap items-center gap-4 pt-3">
              {page > 1 ? <a href={href(show, programme, page - 1)} className={`${LINK} font-semibold text-pri hover:underline`}>{t("prev")}</a> : null}
              {page * PAGE_SIZE < list.total ? <a href={href(show, programme, page + 1)} className={`${LINK} font-semibold text-pri hover:underline`}>{t("nextPage")}</a> : null}
            </MarginRow>
          ) : null}
        </div>

        <aside aria-label={t("figures")} className="pl-[calc(var(--mw)+var(--col-pl))] pr-[var(--col-pr)] pb-6 xl:col-start-2 xl:row-start-1 xl:pl-0 xl:pt-3">
          <h2 className="pt-5 pb-1 font-serif text-section font-semibold text-pri xl:pt-0">{t("figures")}</h2>
          <Figures items={figures} />
        </aside>
      </div>
    </StaffFrame>
  );
}

function Line({ row, lang }: { row: QueueRow; lang: Lang }) {
  const t = st(lang);
  const name = [row.first_name, row.last_name].filter(Boolean).join(" ") || t("noName");
  const todo = row.state === "wait" ? t("waitRow") : row.state === "finish" ? t("ready") : [row.to_check ? t("toCheck", { n: row.to_check }) : "", row.to_ask ? t("toAsk", { n: row.to_ask }) : ""].filter(Boolean).join(", ");
  const age = Math.max(0, Math.floor((Date.now() - Date.parse(row.since)) / 60_000));
  return (
    <li>
      <MarginRow
        marginClassName="pt-3"
        margin={
          <MarginNote strong={fmtDM(row.since, lang)}>
            <span className="block">{spanText(age, lang)}</span>
          </MarginNote>
        }
        columnClassName="border-t border-line py-3"
      >
        <a href={`/staff/scrutiny/${row.id}`} className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 font-serif text-name font-semibold break-words hover:text-pri hover:underline">
          <span>{name}</span>
          <span className="font-sans text-note font-normal text-mut">{row.application_number ?? t("noNumber")}</span>
        </a>
        <p className="break-words">{todo}</p>
        <p className="text-note break-words text-mut">
          {[row.programmes.map((p) => p.name[lang]).join(", "), row.academic_year, row.minor ? t("under18").replaceAll(" ", "\u00a0") : ""].filter(Boolean).join(", ")}
        </p>
      </MarginRow>
    </li>
  );
}
