import { cookies } from "next/headers";
import { Notice } from "../../../components/leads/notice";
import { Pick, TextBox } from "../../../components/leads/field";
import { Button } from "../../../components/ui/button";
import { Icon } from "../../../components/ui/icon";
import { MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import {
  APPLICATION_STATUSES, applicationsHref, canFilterByCategory, CATEGORIES, parseApplicationFilters, QUOTAS, scrutinyOpens,
  type ApplicationCounts, type ApplicationList, type ApplicationRow, type ApplicationStatus,
} from "../../../lib/applications";
import { apps, categoryName, quotaName, statusName } from "../../../lib/applications-copy";
import { baseConfig } from "../../../lib/config";
import { fmtCount } from "../../../lib/count";
import { fmtDM, fmtTime } from "../../../lib/dates";
import { APPLICATION_SEARCH, keptSearch } from "../../../lib/lead-search";
import { listProgrammes } from "../../../lib/leads-api";
import type { Lang } from "../../../lib/messages";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
type Who = { kind: string; roles?: string[] };
type Q = Record<string, string | string[] | undefined>;
const fill = (text: string, values: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");
const LINK = "inline-flex min-h-11 min-w-11 items-center justify-center";

export default async function Applications({ searchParams }: { searchParams: Promise<Q> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = apps(lang);
  const q = await searchParams;
  const one = (k: string): string | undefined => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  // As on Leads: the search text comes from the short cookie the action route set, never from the address.
  const searched = one("searched") === "1" ? keptSearch((await cookies()).get(APPLICATION_SEARCH.cookie)?.value, baseConfig().sessionSecret, session.sub, APPLICATION_SEARCH) : undefined;
  const filters = parseApplicationFilters((k) => (k === "q" ? searched : one(k)));
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(one("page"))) || 1));
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const [list, counts, programmes, intakes] = await Promise.all([
    api<ApplicationList>(session, "list_applications", { p_filters: filters, p_limit: PAGE_SIZE, p_offset: (page - 1) * PAGE_SIZE }),
    api<ApplicationCounts>(session, "application_counts", { p_filters: filters }),
    listProgrammes(session),
    api<{ id: string; academic_year: string }[]>(session, "list_intakes"),
  ]);
  const title = t("title");

  if (!list.granted) {
    return (
      <StaffFrame session={session} roles={roles} current="/staff/applications" title={title}>
        <PageHeader title={title} hideTitleOnPhone />
        <MarginRow columnClassName="pt-2">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{t(list.code === "mfa_required" ? "unfinished" : list.code === "not_permitted" ? "categoryRefused" : "noAccess")}</StatusText>
          </p>
          {list.code === "mfa_required" ? <a href="/staff/mfa" className={`${LINK} font-semibold text-pri underline underline-offset-4`}>{t("finish")}</a> : null}
          {list.code === "not_permitted" ? <a href="/staff/applications" className={`${LINK} font-semibold text-pri underline underline-offset-4`}>{t("clear")}</a> : null}
        </MarginRow>
      </StaffFrame>
    );
  }

  const byStatus: Partial<Record<ApplicationStatus, number>> = counts.granted ? counts.counts : {};
  // Drafts and submitted are always there; the others once they hold something, or while the list is filtered to them.
  const shown = APPLICATION_STATUSES.filter((s) => s === "draft" || s === "submitted" || byStatus[s] || s === filters.status);
  const label = (s: ApplicationStatus): string => (s === "draft" ? t("drafts") : s === "submitted" ? t("awaitingFee") : s === "fee_paid" ? t("awaitingScrutiny") : statusName(lang, s));
  const anyStatus = { ...filters };
  delete anyStatus.status;
  const total = list.total;
  const narrowed = Object.keys(filters).some((k) => k !== "q" && k !== "status");
  const ended = one("searched") === "1" && !filters.q ? t(Object.keys(filters).length > 0 ? "searchEndedFiltered" : "searchEndedAll") : null;
  const tab = (on: boolean) => (on ? `${LINK} font-semibold text-pri underline underline-offset-4` : `${LINK} text-ink hover:underline`);

  return (
    <StaffFrame session={session} roles={roles} current="/staff/applications" title={title} wide>
      <PageHeader
        title={title}
        sub={<span className="font-sans">{total === 1 ? t("countOne") : fill(t("count"), { n: fmtCount(total) })}</span>}
        hideTitleOnPhone
      />
      <Notice info={ended} />

      <MarginRow columnClassName="pt-2">
        <nav aria-label={t("byStatus")} className="flex flex-wrap gap-x-4 text-body">
          <a href={applicationsHref(anyStatus)} aria-current={filters.status ? undefined : "true"} className={tab(!filters.status)}>{t("all")}</a>
          {shown.map((s) => (
            <a key={s} href={applicationsHref({ ...filters, status: s })} aria-current={filters.status === s ? "true" : undefined} className={tab(filters.status === s)}>
              {label(s)}
              <span className="ml-1 text-mut">{fmtCount(byStatus[s] ?? 0)}</span>
            </a>
          ))}
        </nav>
      </MarginRow>

      <MarginRow columnClassName="pt-1 pb-3">
        <form method="post" action="/staff/applications/action" className="grid gap-3">
          {filters.status ? <input type="hidden" name="status" value={filters.status} /> : null}
          <div className="flex items-end gap-2 sm:max-w-xl">
            <TextBox label={t("search")} name="q" autoComplete="off" defaultValue={filters.q ?? ""} maxLength={80} className="min-w-0 flex-1" />
            <Button type="submit" variant="primary">{t("searchGo")}</Button>
          </div>
          {/* On a phone the other filters sit under "Filters", as on Leads. */}
          <details open={narrowed} className="group peer md:hidden">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-semibold text-pri underline underline-offset-4">
              {t("filters")}
              <Icon name="chevron" className="transition-transform group-open:rotate-90" />
            </summary>
          </details>
          <div className="grid grid-cols-1 gap-3 max-md:hidden max-md:peer-open:grid sm:grid-cols-2 lg:grid-cols-4">
            <Pick label={t("programme")} name="programme_id" defaultValue={filters.programme_id ?? ""}>
              <option value="">{t("any")}</option>
              {programmes.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Pick>
            <Pick label={t("intake")} name="intake_id" defaultValue={filters.intake_id ?? ""}>
              <option value="">{t("any")}</option>
              {intakes.map((i) => (
                <option key={i.id} value={i.id}>{i.academic_year}</option>
              ))}
            </Pick>
            <Pick label={t("quota")} name="quota" defaultValue={filters.quota ?? ""}>
              <option value="">{t("any")}</option>
              {QUOTAS.map((v) => (
                <option key={v} value={v}>{quotaName(lang, v)}</option>
              ))}
            </Pick>
            <Pick label={t("under18")} name="minor" defaultValue={filters.minor ?? ""}>
              <option value="">{t("any")}</option>
              <option value="true">{t("yes")}</option>
              <option value="false">{t("no")}</option>
            </Pick>
            {canFilterByCategory(roles) ? (
              <Pick label={t("category")} name="category" defaultValue={filters.category ?? ""}>
                <option value="">{t("any")}</option>
                {CATEGORIES.map((v) => (
                  <option key={v} value={v}>{categoryName(lang, v)}</option>
                ))}
              </Pick>
            ) : null}
            <div className="flex items-end gap-3 sm:col-span-2 lg:col-span-3">
              <Button type="submit" variant="primary">{t("apply")}</Button>
              <Button variant="quiet" asChild>
                <a href="/staff/applications">{t("clear")}</a>
              </Button>
            </div>
          </div>
        </form>
      </MarginRow>

      {list.rows.length === 0 ? (
        <MarginRow columnClassName="py-6">
          <p className="text-lead text-mut">{t(Object.keys(filters).length === 0 ? "none" : filters.q && Object.keys(filters).length === 1 ? "noNumberMatch" : "noMatch")}</p>
          {/* On a wide screen the filters are always open, with their own Clear. */}
          {filters.q ? <a href="/staff/applications" className="inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4 md:hidden">{t("clear")}</a> : null}
        </MarginRow>
      ) : (
        <ul>
          {list.rows.map((row) => (
            <Line key={row.id} row={row} lang={lang} roles={roles} />
          ))}
        </ul>
      )}

      {total > PAGE_SIZE ? (
        <MarginRow columnClassName="flex flex-wrap items-center gap-4 pt-3">
          {page > 1 ? <a href={applicationsHref(filters, { page: String(page - 1) })} className={`${LINK} font-semibold text-pri hover:underline`}>{t("prev")}</a> : null}
          <span className="text-mut">
            {fill(t("showing"), { from: fmtCount((page - 1) * PAGE_SIZE + 1), to: fmtCount(Math.min(page * PAGE_SIZE, total)), total: fmtCount(total) })}
          </span>
          {page * PAGE_SIZE < total ? <a href={applicationsHref(filters, { page: String(page + 1) })} className={`${LINK} font-semibold text-pri hover:underline`}>{t("next")}</a> : null}
        </MarginRow>
      ) : null}
    </StaffFrame>
  );
}

// Columns from md up, a stack on a phone. The name opens the scrutiny page for an officer while it would open, else the lead record for
// someone who may read that lead.
function Line({ row, lang, roles }: { row: ApplicationRow; lang: Lang; roles: string[] }) {
  const t = apps(lang);
  const name = [row.first_name, row.last_name].filter(Boolean).join(" ") || t("noName");
  const head = (
    <>
      <span>{name}</span>
      <span className="font-sans text-note font-normal text-mut">{row.application_number ?? t("noNumber")}</span>
    </>
  );
  const href = scrutinyOpens(roles, row.status) ? `/staff/scrutiny/${row.id}` : row.lead_id ? `/staff/leads/${row.lead_id}` : null;
  const HEAD = "flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 font-serif text-name font-semibold break-words";
  return (
    <li>
      <MarginRow
        marginClassName="pt-3"
        margin={
          <MarginNote strong={fmtDM(row.updated_at, lang)}>
            <span className="block">{fmtTime(row.updated_at, lang)}</span>
          </MarginNote>
        }
        columnClassName="border-t border-line py-3"
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-3 gap-y-1 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.8fr)] md:items-center">
          {href ? (
            <a href={href} className={`${HEAD} hover:text-pri hover:underline`}>{head}</a>
          ) : (
            <p className={HEAD}>{head}</p>
          )}
          <span className="min-w-0 break-words">{row.programmes.map((p) => p.name[lang]).join(", ")}</span>
          <span className="min-w-0">
            {statusName(lang, row.status)}
            <span className="block text-note text-mut">
              {[row.academic_year, row.quota ? fill(t("quotaOf"), { quota: quotaName(lang, row.quota) }) : null, row.minor ? t("under18").replaceAll(" ", "\u00a0") : null].filter(Boolean).join(", ")}
            </span>
          </span>
          <span className={row.owner_name ? "min-w-0 text-mut md:text-ink" : "min-w-0 text-warn"}>{row.owner_name ?? t("unassigned")}</span>
        </div>
      </MarginRow>
    </li>
  );
}
