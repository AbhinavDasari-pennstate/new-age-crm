import { cookies } from "next/headers";
import { Notice } from "../../../components/leads/notice";
import { Pick, TextBox } from "../../../components/leads/field";
import { Button } from "../../../components/ui/button";
import { Figures, type Figure } from "../../../components/ui/figures";
import { Icon } from "../../../components/ui/icon";
import { MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { baseConfig } from "../../../lib/config";
import { fmtCount } from "../../../lib/count";
import { fmtDM } from "../../../lib/dates";
import type { Lang } from "../../../lib/messages";
import { figureRange, indiaDay, parsePaymentFilters, paymentsHref, PURPOSES, CHANNELS, STAFF_STATES, type PaymentFilters, type StaffList, type StaffPayment, type Summary } from "../../../lib/payments";
import { money, pay, type PayKey } from "../../../lib/payments-copy";
import { PAYMENT_SEARCH, typed } from "../../../lib/payments-server";
import { readsAll, readsMoney, recordsPayments, staffError } from "../../../lib/payments-staff";
import { pt } from "../../../lib/portal-copy";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
type Who = { kind: string; roles?: string[] };
type Q = Record<string, string | string[] | undefined>;
const LINK = "inline-flex min-h-11 min-w-11 items-center justify-center";
const ACTION = `${LINK} font-semibold text-pri underline underline-offset-4`;

export default async function Payments({ searchParams }: { searchParams: Promise<Q> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const q = await searchParams;
  const one = (k: string): string | undefined => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  // The typed number comes from the short cookie the action route set, never from the address.
  const searched = one("searched") === "1" ? typed<{ q: string }>((await cookies()).get(PAYMENT_SEARCH.cookie)?.value, baseConfig().sessionSecret, PAYMENT_SEARCH, session.sub).q : undefined;
  const filters = parsePaymentFilters((k) => (k === "q" ? searched : one(k)));
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(one("page"))) || 1));
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const range = figureRange(filters, indiaDay(new Date()));
  const [list, summary] = await Promise.all([
    api<StaffList>(session, "list_payments", { p_filters: filters, p_limit: PAGE_SIZE, p_offset: (page - 1) * PAGE_SIZE }),
    readsAll(roles) ? api<Summary>(session, "payment_summary", { p_from: range.from, p_to: range.to }) : Promise.resolve(null),
  ]);
  const title = pay(lang, "title");
  const frame = (children: React.ReactNode) => (
    <StaffFrame session={session} roles={roles} current="/staff/payments" title={title} wide>
      {children}
    </StaffFrame>
  );

  if (!list.granted) {
    return frame(
      <>
        <PageHeader title={title} hideTitleOnPhone />
        <MarginRow columnClassName="pt-2">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{pay(lang, list.code === "mfa_required" ? "s_mfa" : list.code === "bad_filter" ? "s_badFilter" : "s_noAccess")}</StatusText>
          </p>
          {list.code === "mfa_required" ? <a href="/staff/mfa" className={ACTION}>{pay(lang, "s_finish")}</a> : null}
          {list.code === "bad_filter" ? <a href="/staff/payments" className={ACTION}>{pay(lang, "s_clear")}</a> : null}
        </MarginRow>
      </>,
    );
  }

  const figures: Figure[] = [];
  if (summary && !summary.code) {
    figures.push(
      { value: money(summary.collected_paise, lang), label: pay(lang, "s_collected") },
      { value: money(summary.by_purpose.application_fee.paise, lang), label: pay(lang, "s_ofApplication") },
      { value: money(summary.by_purpose.admission_fee.paise, lang), label: pay(lang, "s_ofAdmission") },
      { value: summary.to_check, label: pay(lang, "s_toCheck"), href: paymentsHref({ state: "to_check" }) },
      { value: money(summary.returning_paise, lang), label: pay(lang, "s_returning"), href: paymentsHref({ state: "returning" }) },
      ...(summary.open_gaps === null ? [] : [{ value: summary.open_gaps, label: pay(lang, "s_toLook"), href: "/staff/payments/checks", urgent: summary.open_gaps > 0 }]),
    );
  }
  const gaps = summary && !summary.code ? (summary.open_gaps ?? 0) : 0;
  const money_ = readsMoney(roles);
  const anyState = { ...filters };
  delete anyState.state;
  const narrowed = Boolean(filters.purpose || filters.channel || filters.from || filters.to);
  const total = list.total;
  const tab = (on: boolean) => (on ? `${LINK} font-semibold text-pri underline underline-offset-4` : `${LINK} text-ink hover:underline`);

  return frame(
    <>
      <PageHeader
        title={title}
        sub={<span className="font-sans">{total === 1 ? pay(lang, "s_countOne") : pay(lang, "s_count", { n: fmtCount(total) })}</span>}
        hideTitleOnPhone
        actions={
          <>
            {recordsPayments(roles) ? (
              <Button variant="primary" wrap asChild>
                <a href="/staff/payments/new">{pay(lang, "s_record")}</a>
              </Button>
            ) : null}
            {readsAll(roles) ? (
              <>
                <Button wrap asChild>
                  <a href="/staff/payments/checks">{pay(lang, "s_checks")}</a>
                </Button>
                <form method="post" action="/staff/payments/export">
                  <input type="hidden" name="from" value={filters.from ?? ""} />
                  <input type="hidden" name="to" value={filters.to ?? ""} />
                  <Button type="submit" wrap>{pay(lang, "s_download")}</Button>
                </form>
              </>
            ) : null}
          </>
        }
      />
      <Notice error={staffError(lang, one("error"))} />
      {gaps > 0 ? (
        <MarginRow columnClassName="pt-2">
          <p role="status" className="text-lead">
            <StatusText tone="hot">{gaps === 1 ? pay(lang, "s_warnOne") : pay(lang, "s_warn", { n: fmtCount(gaps) })}</StatusText>
          </p>
          <a href="/staff/payments/checks" className={ACTION}>{pay(lang, "s_open")}</a>
        </MarginRow>
      ) : null}

      {summary ? (
        <MarginRow columnClassName="pb-2">
          <section aria-labelledby="brief">
            <h2 id="brief" className="pt-3 pb-1 font-serif text-section font-semibold text-pri">{pay(lang, "s_figures")}</h2>
            {summary.code ? (
              <p className="text-mut">{pay(lang, "s_badRange")}</p>
            ) : (
              <>
                <p className="text-small text-mut">{pay(lang, "s_figuresDays", { from: fmtDM(range.from, lang), to: fmtDM(range.to, lang) })}</p>
                {/* The figures of a column share the amount's width, so that a large sum moves every label with it and none stands out of line. */}
                <div className="[&>dl]:grid [&>dl]:grid-cols-[minmax(70px,max-content)_minmax(0,1fr)] [&>dl>div]:col-span-2 [&>dl>div]:grid-cols-subgrid [&>dl>div]:py-2 md:[&>dl]:grid-cols-[repeat(3,minmax(70px,max-content)_minmax(0,1fr))] md:[&>dl]:gap-x-8">
                  <Figures items={figures} />
                </div>
              </>
            )}
          </section>
        </MarginRow>
      ) : null}

      <MarginRow columnClassName="pt-2">
        <nav aria-label={pay(lang, "s_byState")} className="flex flex-wrap gap-x-4 text-body">
          <a href={paymentsHref(anyState)} aria-current={filters.state ? undefined : "true"} className={tab(!filters.state)}>{pay(lang, "s_all")}</a>
          {STAFF_STATES.filter((s) => money_ || s !== "waived").map((s) => (
            <a key={s} href={paymentsHref({ ...filters, state: s })} aria-current={filters.state === s ? "true" : undefined} className={tab(filters.state === s)}>
              {pay(lang, `s_state_${s}`)}
            </a>
          ))}
        </nav>
      </MarginRow>

      <MarginRow columnClassName="pt-1 pb-3">
        <form method="post" action="/staff/payments/action" className="grid gap-3">
          <input type="hidden" name="intent" value="search" />
          {filters.state ? <input type="hidden" name="state" value={filters.state} /> : null}
          <div className="flex items-end gap-2 sm:max-w-xl">
            <TextBox label={pay(lang, money_ ? "s_search" : "s_searchNumber")} name="q" autoComplete="off" defaultValue={filters.q ?? ""} maxLength={80} className="min-w-0 flex-1" />
            <Button type="submit" variant="primary">{pay(lang, "s_searchGo")}</Button>
          </div>
          {/* On a phone the other filters sit under "Filters", as on Applications. */}
          <details open={narrowed} className="group peer md:hidden">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-semibold text-pri underline underline-offset-4">
              {pay(lang, "s_filters")}
              <Icon name="chevron" className="transition-transform group-open:rotate-90" />
            </summary>
          </details>
          <div className="grid grid-cols-1 gap-3 max-md:hidden max-md:peer-open:grid sm:grid-cols-2 lg:grid-cols-4">
            <Pick label={pay(lang, "s_item")} name="purpose" defaultValue={filters.purpose ?? ""}>
              <option value="">{pay(lang, "s_any")}</option>
              {PURPOSES.map((v) => (
                <option key={v} value={v}>{pt(lang, v)}</option>
              ))}
            </Pick>
            {money_ ? (
              <Pick label={pay(lang, "s_came")} name="channel" defaultValue={filters.channel ?? ""}>
                <option value="">{pay(lang, "s_any")}</option>
                {CHANNELS.map((v) => (
                  <option key={v} value={v}>{pay(lang, v === "online" ? "s_online" : "s_office")}</option>
                ))}
              </Pick>
            ) : null}
            <TextBox label={pay(lang, "s_from")} name="from" type="date" defaultValue={filters.from ?? ""} />
            <TextBox label={pay(lang, "s_to")} name="to" type="date" defaultValue={filters.to ?? ""} />
            <div className="flex items-end gap-3 sm:col-span-2 lg:col-span-4">
              <Button type="submit" variant="primary">{pay(lang, "s_apply")}</Button>
              <Button variant="quiet" asChild>
                <a href="/staff/payments">{pay(lang, "s_clear")}</a>
              </Button>
            </div>
          </div>
        </form>
      </MarginRow>

      {list.rows.length === 0 ? (
        <MarginRow columnClassName="py-6">
          <p className="text-lead text-mut">{pay(lang, Object.keys(filters).length === 0 ? "s_none" : "s_noMatch")}</p>
          {filters.q ? <a href="/staff/payments" className={`${ACTION} md:hidden`}>{pay(lang, "s_clear")}</a> : null}
        </MarginRow>
      ) : (
        <ul>
          {list.rows.map((row) => (
            <Line key={row.id} row={row} lang={lang} />
          ))}
        </ul>
      )}

      {total > PAGE_SIZE ? <Pages lang={lang} filters={filters} page={page} total={total} /> : null}
    </>,
  );
}

function Pages({ lang, filters, page, total }: { lang: Lang; filters: PaymentFilters; page: number; total: number }) {
  return (
    <MarginRow columnClassName="flex flex-wrap items-center gap-4 pt-3">
      {page > 1 ? <a href={paymentsHref(filters, { page: String(page - 1) })} className={`${LINK} font-semibold text-pri hover:underline`}>{pay(lang, "s_prev")}</a> : null}
      <span className="text-mut">{pay(lang, "s_showing", { from: fmtCount((page - 1) * PAGE_SIZE + 1), to: fmtCount(Math.min(page * PAGE_SIZE, total)), total: fmtCount(total) })}</span>
      {page * PAGE_SIZE < total ? <a href={paymentsHref(filters, { page: String(page + 1) })} className={`${LINK} font-semibold text-pri hover:underline`}>{pay(lang, "s_next")}</a> : null}
    </MarginRow>
  );
}

// A row holds only what the database gave this reader: a team leader or counsellor gets no amount, method, receipt or settlement.
function Line({ row, lang }: { row: StaffPayment; lang: Lang }) {
  return (
    <li>
      <MarginRow marginClassName="pt-3" margin={<MarginNote strong={fmtDM(row.paid_at ?? row.made_at, lang)} />} columnClassName="border-t border-line py-3">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-3 gap-y-1 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)] md:items-center">
          <a href={`/staff/payments/${row.id}`} className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 font-serif text-name font-semibold break-words hover:text-pri hover:underline">
            {/* A closed record names nobody: only money waiting for its check is still listed. */}
            {row.application_number === null ? <span>{pay(lang, "s_closedName")}</span> : (
              <>
                <span>{row.name}</span>
                <span className="font-sans text-note font-normal whitespace-nowrap text-mut">{row.application_number}</span>
              </>
            )}
          </a>
          <span className="min-w-0">
            {pt(lang, row.purpose)}
            {row.amount_paise === undefined ? null : <span className="ml-2 font-semibold tabular-nums">{money(row.amount_paise, lang)}</span>}
          </span>
          <span className="min-w-0">
            {/* Office money is returned by a person: nothing sends it. */}
            {pay(lang, row.state === "returning" && row.channel === "office" ? "s_state_byHand" : (`s_state_${row.state}` as PayKey))}
            {row.method ? <span className="block text-note text-mut">{pay(lang, `method_${row.method}` as PayKey)}</span> : null}
          </span>
          {row.receipt_number || row.settled_at ? (
            <span className="min-w-0 text-note text-mut tabular-nums">
              {row.receipt_number}
              {row.settled_at ? <span className="block">{pay(lang, "s_settled", { day: fmtDM(row.settled_at, lang) })}</span> : null}
            </span>
          ) : null}
        </div>
      </MarginRow>
    </li>
  );
}
