import { Notice } from "../../../components/leads/notice";
import { Pick, TextBox } from "../../../components/leads/field";
import { Button } from "../../../components/ui/button";
import { Figures, type Figure } from "../../../components/ui/figures";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { fmtCount } from "../../../lib/count";
import { auditKpis, auditSearch, type AuditFilters, type AuditRow } from "../../../lib/breach-api";
import { actionName, AUDIT_TABLES, ccopy, cfill, complianceError, ctext, kindName, tableName, whoName } from "../../../lib/compliance-copy";
import { fmtDM, fmtTime } from "../../../lib/dates";
import type { Lang } from "../../../lib/messages";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
type Search = Partial<Record<"who" | "actor" | "action" | "kind" | "table" | "subject" | "from" | "to" | "before" | "error", string>>;

const WHO = ["user", "agent", "system"];
const ACTIONS = ["insert", "update", "delete", "reveal", "access_denied", "privileged_read", "alert"];
const KINDS = ["any_export", "break_glass", "contact_read", "send_destination", "breach_pack"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const NAME = /^[a-z_]{1,80}$/;
const ID = /^[A-Za-z0-9._:-]{1,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const dayStart = (d: string): string => new Date(Date.parse(`${d}T00:00:00+05:30`)).toISOString();
const nextDay = (d: string): string => new Date(Date.parse(`${d}T00:00:00+05:30`) + 86_400_000).toISOString();

// The address says what to look for; only a known value becomes a filter, so a crafted link filters nothing it should not.
function filtersOf(q: Search): AuditFilters {
  const f: AuditFilters = {};
  if (q.who && WHO.includes(q.who)) f.actor_kind = q.who;
  if (q.actor && UUID.test(q.actor)) f.actor_id = q.actor;
  if (q.action && ACTIONS.includes(q.action)) f.action = q.action;
  if (q.kind && KINDS.includes(q.kind)) f.detail_kind = q.kind;
  if (q.table && NAME.test(q.table)) f.table_name = q.table;
  if (q.subject && ID.test(q.subject)) f.subject = q.subject;
  if (q.from && DAY.test(q.from)) f.from = dayStart(q.from);
  if (q.to && DAY.test(q.to)) f.to = nextDay(q.to);
  return f;
}

function actor(r: AuditRow, lang: Lang): string {
  const t = ccopy(lang);
  if (r.actor_kind === "agent") return cfill(t("aBehalf"), { agent: r.actor_label ?? "", name: r.actor_name ?? "" });
  if (r.actor_kind === "user") return r.actor_name ?? r.actor_label ?? "-";
  return r.actor_label ? `${t("aSystem")}: ${r.actor_label}` : t("aSystem");
}

function Row({ r, lang }: { r: AuditRow; lang: Lang }) {
  const t = ccopy(lang);
  const kind = typeof r.detail?.kind === "string" ? r.detail.kind : null;
  const named = kind && kindName(kind, lang) !== kind ? kindName(kind, lang) : null;
  const what = (r.action === "privileged_read" || r.action === "alert") && named ? named : actionName(r.action, lang);
  return (
    <li data-testid="audit-row">
      <MarginRow margin={<MarginNote strong={fmtDM(r.at, lang)} short={fmtDM(r.at, lang)}>{fmtTime(r.at, lang)}</MarginNote>} columnClassName="border-t border-line py-3">
        <p className="text-body">
          <span className="font-semibold">{actor(r, lang)}</span>
          <span className="text-mut">. </span>
          <StatusText tone={r.action === "access_denied" ? "warn" : "plain"}>{what}</StatusText>
          {r.table_name ? <span className="text-mut">, {tableName(r.table_name, lang)}</span> : null}
        </p>
        {r.fields.length > 0 ? <p className="text-small text-mut">{cfill(t("aFields"), { list: r.fields.join(", ") })}</p> : null}
        {r.reason ? <p className="text-small text-mut">{cfill(t("aReason"), { text: r.reason })}</p> : null}
      </MarginRow>
    </li>
  );
}

export default async function AuditLog({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = ccopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const before = q.before && /^\d{1,18}$/.test(q.before) ? Number(q.before) : null;
  // The figures are asked for only once the log itself was allowed, so a refusal is one row in the log, not two.
  const found = await auditSearch(session, filtersOf(q), before);
  const kpis = found ? await auditKpis(session) : null;

  const top = kpis?.reveals_today_top.slice(0, 5) ?? [];
  const oneId = filtersOf(q).actor_id;
  // The name of the person the log is narrowed to: from a row of this page, else from the day's list, else a plain word.
  const oneName = oneId ? (found?.rows.find((r) => r.actor_id === oneId)?.actor_name ?? top.find((x) => x.actor_id === oneId)?.name ?? null) : null;
  const figures: Figure[] = kpis
    ? [
        { value: kpis.reveals_today_total, label: t("kReveals") },
        { value: kpis.exports_week, label: t("kExports") },
        { value: kpis.refused_today, label: t("kRefusedDay"), compare: cfill(t("kRefusedWeek") + ": {n}", { n: fmtCount(kpis.refused_week) }) },
        { value: kpis.privileged_reads_week, label: t("kPriv") },
        { value: kpis.break_glass_week, label: t("kBg") },
      ]
    : [];
  const keep = (extra: Record<string, string>, drop?: string) => {
    const p = new URLSearchParams();
    for (const k of ["who", "actor", "action", "kind", "table", "subject", "from", "to"] as const) if (q[k] && k !== drop) p.set(k, q[k] as string);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    const qs = p.toString();
    return qs ? `/staff/audit?${qs}` : "/staff/audit";
  };

  return (
    <StaffFrame session={session} roles={roles} current="/staff/audit" title={t("aTitle")}>
      <PageHeader title={t("aTitle")} sub={t("aSub")} hideTitleOnPhone />
      <Notice error={complianceError(q.error, lang)} />
      {kpis === null || found === null ? (
        <MarginRow columnClassName="pt-3"><p role="status" className="text-lead"><StatusText tone="warn">{ctext(lang, "errNotPermitted")}</StatusText></p></MarginRow>
      ) : (
        <>
          <MarginHeading>{t("kTitle")}</MarginHeading>
          <MarginRow><Figures items={figures} /></MarginRow>

          <MarginHeading>{t("kRevealsBy")}</MarginHeading>
          {top.length === 0 ? (
            <MarginRow columnClassName="border-t border-line py-2"><p className="text-body text-mut">{t("kNobody")}</p></MarginRow>
          ) : (
            <ul data-testid="reveal-top">
              {top.map((x) => (
                <li key={x.actor_id ?? x.label ?? "-"}>
                  <MarginRow marginClassName="wrap-anywhere" margin={<MarginNote strong={fmtCount(x.count)} />} columnClassName="border-t border-line py-2">
                    <p className="text-body">
                      {x.actor_id ? <a href={`/staff/audit?actor=${x.actor_id}&action=reveal`} className="inline-flex min-h-11 items-center text-pri underline underline-offset-4">{x.name ?? x.label ?? "-"}</a> : (x.name ?? x.label ?? "-")}
                    </p>
                  </MarginRow>
                </li>
              ))}
            </ul>
          )}

          <MarginHeading>{t("fTitle")}</MarginHeading>
          <MarginRow columnClassName="border-t border-line py-3">
            {oneId ? (
              <p className="mb-3 text-body" data-testid="audit-one">
                <span className="font-semibold">{cfill(t("fOnePerson"), { name: oneName ?? "-" })}</span>{" "}
                <a href={keep({}, "actor")} className="inline-flex min-h-11 items-center text-pri underline underline-offset-4">{t("fAllPeople")}</a>
              </p>
            ) : null}
            <form method="get" action="/staff/audit" className="grid max-w-xl gap-3">
              {oneId ? <input type="hidden" name="actor" value={oneId} /> : (
                <Pick name="who" label={t("fWho")} defaultValue={q.who ?? ""}>
                  <option value="">{whoName("any", lang)}</option>
                  {WHO.map((w) => <option key={w} value={w}>{whoName(w, lang)}</option>)}
                </Pick>
              )}
              <Pick name="action" label={t("fAction")} defaultValue={q.action ?? ""}>
                <option value="">{actionName("any", lang)}</option>
                {ACTIONS.map((a) => <option key={a} value={a}>{actionName(a, lang)}</option>)}
              </Pick>
              <Pick name="kind" label={t("fKind")} defaultValue={q.kind ?? ""}>
                <option value="">{kindName("any", lang)}</option>
                {KINDS.map((k) => <option key={k} value={k}>{kindName(k, lang)}</option>)}
              </Pick>
              <TextBox name="table" label={t("fTable")} list="audit-tables" placeholder={t("tn_any")} maxLength={80} defaultValue={q.table ?? ""} />
              <datalist id="audit-tables">
                {AUDIT_TABLES.map((x) => <option key={x} value={x} label={tableName(x, lang)} />)}
              </datalist>
              <TextBox name="subject" label={t("fSubject")} maxLength={80} defaultValue={q.subject ?? ""} />
              <TextBox name="from" type="date" label={t("fFrom")} defaultValue={q.from ?? ""} />
              <TextBox name="to" type="date" label={t("fTo")} defaultValue={q.to ?? ""} />
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" type="submit">{t("fApply")}</Button>
                <Button variant="quiet" asChild><a href="/staff/audit">{t("fClear")}</a></Button>
              </div>
            </form>
          </MarginRow>

          <MarginHeading count={found.rows.length}>{t("aEntries")}</MarginHeading>
          {found.rows.length === 0 ? (
            <MarginRow columnClassName="pb-3"><p className="text-body text-mut">{t("aNone")}</p></MarginRow>
          ) : (
            <ul>{found.rows.map((r) => <Row key={r.id} r={r} lang={lang} />)}</ul>
          )}
          {found.next ? (
            <MarginRow columnClassName="border-t border-line py-2">
              <Button variant="quiet" asChild><a href={keep({ before: String(found.next) })}>{t("aOlder")}</a></Button>
            </MarginRow>
          ) : null}
        </>
      )}
    </StaffFrame>
  );
}
