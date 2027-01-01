import { filtersToQuery, LEAD_SORTS, parseFilters, QUICK_FILTERS, type LeadFilters } from "@newage/core/leads";
import { cookies } from "next/headers";
import { Button } from "../../../components/ui/button";
import { MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { Notice } from "../../../components/leads/notice";
import { Pick, TextBox } from "../../../components/leads/field";
import { baseConfig } from "../../../lib/config";
import { fmtCount } from "../../../lib/count";
import { fmtDM, fmtTime } from "../../../lib/dates";
import { keptSearch, LEAD_SEARCH_COOKIE } from "../../../lib/lead-search";
import { fullName, leadCounts, listAssignees, listProgrammes, listSavedViews, listStages, listTeams, overdueFollowUps, searchLeads, type LeadRow } from "../../../lib/leads-api";
import { copy, doneNotice, errorNotice, fill, reasonName, sourceOptions, stageName } from "../../../lib/leads-copy";
import { api, requireStaff } from "../../../lib/session-server";
import { seesLeadHistory, StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
type Who = { kind: string; roles?: string[] };
type Q = Record<string, string | string[] | undefined>;

const canBulk = (roles: string[]): boolean => roles.some((r) => ["DIR", "ADM", "TL"].includes(r));
const canExport = (roles: string[]): boolean => roles.some((r) => ["DIR", "ADM", "DPO", "TL", "MKM", "MKE"].includes(r));

export default async function Leads({ searchParams }: { searchParams: Promise<Q> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = copy(lang);
  const q = await searchParams;
  const one = (k: string): string | undefined => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  // The search text is never read from the address: it comes from the short cookie the action route set, and only when the address says a
  // search is on, so the Leads link in the menu and "Clear" show every lead.
  const searched = one("searched") === "1" ? keptSearch((await cookies()).get(LEAD_SEARCH_COOKIE)?.value, baseConfig().sessionSecret, session.sub) : undefined;
  const filters: LeadFilters = parseFilters((k) => (k === "q" ? searched : one(k)));
  const sort = LEAD_SORTS.find((s) => s === one("sort")) ?? "recent";
  const page = Math.max(1, Math.min(10_000, Number(one("page")) || 1));
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];

  // The badge in the nav is asked for here, with the rest, so the frame finds it already on its way (overdueFollowUps is cached per request).
  const [rows, counts, stages, assignees, programmes, teams, views] = await Promise.all([
    searchLeads(session, filters, PAGE_SIZE, (page - 1) * PAGE_SIZE, sort),
    leadCounts(session, filters),
    listStages(session),
    listAssignees(session),
    listProgrammes(session),
    listTeams(session),
    listSavedViews(session),
    overdueFollowUps(session).catch(() => null),
  ]);
  const total = counts?.in_view ?? rows.length;
  const here = (extra: Record<string, string | undefined> = {}, f: LeadFilters = filters): string => `/staff/leads${filtersToQuery(f, { sort: sort === "recent" ? undefined : sort, searched: f.q ? "1" : undefined, ...extra })}`;
  // The address says a search is on and no text came back: it is kept for ten minutes only. Say so, or this list passes for the search.
  const ended = one("searched") === "1" && !filters.q ? c(Object.keys(filters).length > 0 ? "searchEndedFiltered" : "searchEndedAll") : null;
  const active = stages.filter((s) => s.active);
  const bulk = canBulk(roles);
  const now = new Date();
  // The filters again as form fields (dates back to a day), for the forms that carry the view: save it, export it. A saved view never
  // keeps the search text; the export posts it, because the file is the view the person is looking at.
  const filterFields = [...new URLSearchParams(filtersToQuery(filters))];
  const savable = filterFields.length > 0;
  // The filters that live under "Filters" on a phone: open when one is set. The search box and the quick tabs stay in view.
  const narrowed = Object.keys(filters).some((k) => k !== "q" && k !== "quick") || sort !== "recent";

  const quick: { key: (typeof QUICK_FILTERS)[number] | null; label: string; n: number | undefined }[] = [
    { key: null, label: c("quickAll"), n: undefined },
    { key: "untouched", label: c("quickUntouched"), n: counts?.untouched },
    // For a person who cannot see follow-ups an "Overdue" filter would always say 0.
    ...(seesLeadHistory(roles) ? [{ key: "overdue" as const, label: c("quickOverdue"), n: counts?.overdue }] : []),
    { key: "unassigned", label: c("quickUnassigned"), n: counts?.unassigned },
    { key: "mine", label: c("quickMine"), n: undefined },
  ];
  const withoutQuick: LeadFilters = { ...filters };
  delete withoutQuick.quick;

  return (
    <StaffFrame session={session} roles={roles} current="/staff/leads" title={c("leadsTitle")} wide>
      <PageHeader
        title={c("leadsTitle")}
        sub={<span className="font-sans">{`${fmtCount(total)} ${c(total === 1 ? "leadsCountOne" : "leadsCount")}`}</span>}
        hideTitleOnPhone
        actions={
          <>
            {canBulk(roles) ? (
              <Button variant="quiet" asChild>
                <a href="/staff/duplicates">{c("dupSeeAll")}</a>
              </Button>
            ) : null}
            {canExport(roles) ? (
              <form method="post" action="/staff/leads/export">
                {filterFields.map(([k, v]) => (
                  <input key={k} type="hidden" name={k} value={v} />
                ))}
                {filters.q ? <input type="hidden" name="q" value={filters.q} /> : null}
                <Button type="submit">{c("exportMasked")}</Button>
              </form>
            ) : null}
          </>
        }
      />
      <Notice done={doneNotice(one("done"), lang)} error={errorNotice(one("error"), lang)} info={ended} />

      <MarginRow columnClassName="pt-2">
        <nav aria-label={c("filters")} className="flex flex-wrap gap-x-4 text-body">
          {quick.map((x) => {
            const on = (filters.quick ?? null) === x.key;
            return (
              <a key={x.key ?? "all"} href={here({ page: undefined }, x.key ? { ...withoutQuick, quick: x.key } : withoutQuick)} aria-current={on ? "true" : undefined} className={on ? "inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-pri underline underline-offset-4" : "inline-flex min-h-11 min-w-11 items-center justify-center text-ink hover:underline"}>
                {x.label}
                {x.n !== undefined ? <span className="ml-1 text-mut">{fmtCount(x.n)}</span> : null}
              </a>
            );
          })}
        </nav>
      </MarginRow>

      <MarginRow columnClassName="pt-1 pb-3">
        <form method="post" action="/staff/leads/action" className="grid gap-3">
          <input type="hidden" name="intent" value="search" />
          <div className="flex items-end gap-2 sm:max-w-xl">
            <TextBox label={c("fSearch")} name="q" autoComplete="off" defaultValue={filters.q ?? ""} autoFocus={one("find") === "1"} className="min-w-0 flex-1" />
            <Button type="submit" variant="primary">{c("searchGo")}</Button>
          </div>
          {/* On a phone the other filters sit under "Filters" so the first lead is not pushed off the screen; from md up they are always open. */}
          <details open={narrowed} className="peer md:hidden">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center font-semibold text-pri underline underline-offset-4">{c("filters")}</summary>
          </details>
          <div className="grid grid-cols-1 gap-3 max-md:hidden max-md:peer-open:grid sm:grid-cols-2 lg:grid-cols-4">
          <Pick label={c("fStage")} name="stage" defaultValue={filters.stage ?? ""}>
            <option value="">{c("fAny")}</option>
            {active.map((s) => (
              <option key={s.code} value={s.code}>{lang === "hi" ? s.name_hi : s.name_en}</option>
            ))}
          </Pick>
          <Pick label={c("fOwner")} name="owner_id" defaultValue={filters.owner_id ?? ""}>
            <option value="">{c("fAny")}</option>
            <option value="none">{c("fNobody")}</option>
            {assignees.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </Pick>
          <Pick label={c("fProgramme")} name="programme_id" defaultValue={filters.programme_id ?? ""}>
            <option value="">{c("fAny")}</option>
            {programmes.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Pick>
          <Pick label={c("fTeam")} name="team_id" defaultValue={filters.team_id ?? ""}>
            <option value="">{c("fAny")}</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </Pick>
          <Pick label={c("fSource")} name="source" defaultValue={filters.source ?? ""}>
            <option value="">{c("fAny")}</option>
            {sourceOptions(lang, { all: true, current: filters.source ?? null }).map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Pick>
          <TextBox label={c("fState")} name="state" defaultValue={filters.state ?? ""} />
          <Pick label={c("fVerified")} name="verified" defaultValue={filters.verified ?? ""}>
            <option value="">{c("fAny")}</option>
            <option value="true">{c("fYes")}</option>
            <option value="false">{c("fNo")}</option>
          </Pick>
          <Pick label={c("sortLabel")} name="sort" defaultValue={sort}>
            <option value="recent">{c("sortRecent")}</option>
            <option value="oldest">{c("sortOldest")}</option>
            <option value="quiet">{c("sortQuiet")}</option>
            <option value="name">{c("sortName")}</option>
          </Pick>
          {filters.quick ? <input type="hidden" name="quick" value={filters.quick} /> : null}
          <div className="flex items-end gap-3 sm:col-span-2 lg:col-span-3">
            <Button type="submit" variant="primary">{c("apply")}</Button>
            <Button variant="quiet" asChild>
              <a href="/staff/leads">{c("clear")}</a>
            </Button>
          </div>
          </div>
        </form>
      </MarginRow>

      {views.length > 0 || savable ? (
        <MarginRow columnClassName="pb-3">
          <section aria-label={c("views")} className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-3 text-body">
            <h2 className="font-serif text-name font-semibold text-pri">{c("views")}</h2>
            {views.map((v) => (
              <span key={v.id} className="flex items-center gap-1">
                <a href={`/staff/leads${filtersToQuery(v.filters as LeadFilters)}`} className="inline-flex min-h-11 min-w-11 items-center justify-center hover:underline">
                  {v.name}
                  {v.team_id ? <span className="ml-1 text-note text-mut">{c("viewTeam")}</span> : null}
                </a>
                {v.mine ? (
                  <form method="post" action="/staff/leads/action">
                    <input type="hidden" name="intent" value="delete_view" />
                    <input type="hidden" name="view" value={v.id} />
                    <Button type="submit" variant="quiet" aria-label={`${c("viewDelete")}: ${v.name}`} className="text-note text-mut">×</Button>
                  </form>
                ) : null}
              </span>
            ))}
          </section>
          {savable ? (
            <form method="post" action="/staff/leads/action" className="mt-1 flex flex-wrap items-end gap-3">
              <input type="hidden" name="intent" value="save_view" />
              {filterFields.map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              <TextBox label={c("viewName")} name="name" required maxLength={60} className="w-56" />
              <label className="flex min-h-11 items-center gap-2 text-body">
                <input type="checkbox" name="share" value="1" className="size-5" />
                {c("viewShare")}
              </label>
              <Button type="submit">{c("viewSave")}</Button>
            </form>
          ) : null}
          {savable && filters.q ? <p className="mt-1 text-note text-mut">{c("viewNoSearch")}</p> : null}
        </MarginRow>
      ) : null}

      <form method="post" action="/staff/leads/action">
        <input type="hidden" name="back" value={here({ page: page > 1 ? String(page) : undefined })} />
        {rows.length === 0 ? (
          <MarginRow columnClassName="py-6">
            <p className="text-lead text-mut">{c("noLeads")}</p>
          </MarginRow>
        ) : (
          <ul>
            {rows.map((l) => (
              <LeadLine key={l.id} l={l} lang={lang} bulk={bulk} stage={stageName(stages, l.stage, lang)} reason={reasonName(stages, l.stage, l.sub_reason, lang)} now={now} unassigned={c("unassignedWord")} select={c("select")} quietFor={c("quietFor")} />
            ))}
          </ul>
        )}

        {bulk && rows.length > 0 ? (
          <MarginRow columnClassName="pt-4 pb-2">
            <fieldset className="grid gap-3 border-t border-line pt-3 md:grid-cols-2">
              <legend className="font-serif text-name font-semibold text-pri">{c("selectedActions")}</legend>
              <div className="flex flex-wrap items-end gap-2">
                <Pick label={c("assignTo")} name="owner" className="min-w-52">
                  <option value="">{c("choosePerson")}</option>
                  {assignees.map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({a.team_name})</option>
                  ))}
                </Pick>
                <Button type="submit" name="intent" value="assign">{c("assign")}</Button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <Pick label={c("moveTo")} name="stage" className="min-w-44">
                  <option value="">{c("chooseStage")}</option>
                  {active.map((s) => (
                    <option key={s.code} value={s.code}>{lang === "hi" ? s.name_hi : s.name_en}</option>
                  ))}
                </Pick>
                <Pick label={c("reason")} name="sub_reason" className="min-w-44">
                  <option value="">{c("chooseReason")}</option>
                  {active.filter((s) => s.sub_reasons.length > 0).map((s) => (
                    <optgroup key={s.code} label={lang === "hi" ? s.name_hi : s.name_en}>
                      {s.sub_reasons.map((r) => (
                        <option key={r.code} value={r.code}>{lang === "hi" ? r.name_hi : r.name_en}</option>
                      ))}
                    </optgroup>
                  ))}
                </Pick>
                <Button type="submit" name="intent" value="stage">{c("move")}</Button>
              </div>
            </fieldset>
          </MarginRow>
        ) : null}
      </form>

      {total > PAGE_SIZE ? (
        <MarginRow columnClassName="flex flex-wrap items-center gap-4 pt-3">
          {page > 1 ? <a href={here({ page: String(page - 1) })} className="inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-pri hover:underline">{c("prev")}</a> : null}
          <span className="text-mut">
            {c("showing")} {fmtCount((page - 1) * PAGE_SIZE + 1)}-{fmtCount(Math.min(page * PAGE_SIZE, total))} {c("of")} {fmtCount(total)}
          </span>
          {page * PAGE_SIZE < total ? <a href={here({ page: String(page + 1) })} className="inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-pri hover:underline">{c("next")}</a> : null}
        </MarginRow>
      ) : null}
    </StaffFrame>
  );
}

function LeadLine({ l, lang, bulk, stage, reason, now, unassigned, select, quietFor }: { l: LeadRow; lang: "en" | "hi"; bulk: boolean; stage: string; reason: string | null; now: Date; unassigned: string; select: string; quietFor: string }) {
  const quiet = now.getTime() - new Date(l.last_activity_at ?? l.created_at).getTime();
  // With a tick box the phone, stage and owner line up under the name, in the second column; without one there is only one column.
  const sub = bulk ? "col-start-2 md:col-start-auto" : "";
  return (
    <li>
      <MarginRow
        marginClassName="pt-3"
        margin={
          <MarginNote strong={fmtDM(l.created_at, lang)}>
            <span className="block">{fmtTime(l.created_at, lang)}</span>
            {quiet > 24 * 3600_000 ? <span className="block text-note">{fill(quietFor, { n: Math.floor(quiet / 86_400_000) })}</span> : null}
          </MarginNote>
        }
        columnClassName="border-t border-line py-3"
      >
        <div className={`grid items-start gap-x-3 ${bulk ? "grid-cols-[auto_minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)]"} gap-y-1 md:grid-cols-[auto_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-center`}>
          {bulk ? (
            <label className="-mt-1 flex size-11 items-center justify-center md:mt-0">
              <input type="checkbox" name="ids" value={l.id} aria-label={`${select}: ${fullName(l)}`} className="size-5" />
            </label>
          ) : (
            <span aria-hidden="true" className="hidden md:block" />
          )}
          <a href={`/staff/leads/${l.id}`} className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 font-serif text-name font-semibold hover:text-pri hover:underline">
            <span>{fullName(l)}</span>
            <span className="font-sans text-note font-normal text-mut">{l.enquiry_ref}</span>
          </a>
          <span className={`${sub} text-mut md:text-ink`}>{l.phone_masked ?? "-"}</span>
          <span className={sub}>
            {stage}
            {reason ? <span className="text-mut">, {reason}</span> : null}
          </span>
          <span className={l.owner_name ? `${sub} text-mut md:text-ink` : `${sub} text-warn`}>{l.owner_name ?? unassigned}</span>
        </div>
      </MarginRow>
    </li>
  );
}
