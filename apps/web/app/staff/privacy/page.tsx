import { Notice } from "../../../components/leads/notice";
import { Button } from "../../../components/ui/button";
import { Figures, type Figure } from "../../../components/ui/figures";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { fmtCount } from "../../../lib/count";
import { fmtDM } from "../../../lib/dates";
import { privacyKpis, privacyRequests, type RequestRow } from "../../../lib/privacy-api";
import { kindName, outcomeName, pcopy, privacyDone, privacyError, purposePhrase, statusName } from "../../../lib/privacy-copy";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

// The DPO's desk (blueprint 7.30): the figures that say the rights are being met, and the requests, soonest answer first.
export default async function Privacy({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = pcopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const [kpis, requests] = await Promise.all([privacyKpis(session), privacyRequests(session)]);
  const now = Date.now();
  const rows = [...requests].sort((a, b) => Number(a.status !== "open" && a.status !== "awaiting_second") - Number(b.status !== "open" && b.status !== "awaiting_second") || a.due_at.localeCompare(b.due_at));
  const late = (r: RequestRow): boolean => (r.status === "open" || r.status === "awaiting_second") && Date.parse(r.due_at) < now;
  const figures: Figure[] = kpis
    ? [
        { value: kpis.open_requests, label: t("kpiOpen") },
        { value: kpis.due_in_14_days, label: t("kpiDue") },
        { value: kpis.overdue, label: t("kpiOverdue"), urgent: kpis.overdue > 0 },
        { value: String(kpis.median_days_to_close ?? "-"), label: t("kpiMedian") },
        { value: kpis.erasures_awaiting_second, label: t("kpiAwaiting") },
        { value: kpis.withdrawals_not_applied ?? "-", label: t("kpiNotApplied"), compare: kpis.withdrawals_not_applied === null ? t("kpiNotYet") : t("kpiNotAppliedHint"), urgent: (kpis.withdrawals_not_applied ?? 0) > 0 },
        { value: kpis.parent_starts_not_completed ?? "-", label: t("kpiParent"), compare: kpis.parent_starts_not_completed === null ? t("kpiNotYet") : undefined },
        { value: kpis.profiles_frozen_by_verified_dob ?? "-", label: t("kpiFrozen"), compare: kpis.profiles_frozen_by_verified_dob === null ? t("kpiNotYet") : undefined },
      ]
    : [];
  const byPurpose = kpis ? Object.entries(kpis.withdrawals_by_purpose) : [];

  return (
    <StaffFrame session={session} roles={roles} current="/staff/privacy" title={t("privTitle")}>
      <PageHeader
        title={t("privTitle")}
        sub={t("privSub")}
        hideTitleOnPhone
        actions={
          <>
            <Button variant="primary" asChild>
              <a href="/staff/privacy/new">{t("takeRequest")}</a>
            </Button>
            <Button variant="secondary" asChild>
              <a href="/staff/privacy/retention">{t("retentionLink")}</a>
            </Button>
          </>
        }
      />
      <Notice done={privacyDone(q.done, lang)} error={privacyError(q.error, lang)} />
      {kpis ? (
        <>
          <MarginHeading>{t("kpiTitle")}</MarginHeading>
          <MarginRow>
            <Figures items={figures} />
            <p className="mt-2 text-body font-semibold">{t("kpiByPurpose")}</p>
            {byPurpose.length === 0 ? (
              <p className="text-body text-mut">{t("kpiNone")}</p>
            ) : (
              <ul className="text-body">
                {byPurpose.map(([p, n]) => (
                  <li key={p}>
                    {purposePhrase(p, lang)}: <b className="font-semibold tabular-nums">{fmtCount(n)}</b>
                  </li>
                ))}
              </ul>
            )}
          </MarginRow>
        </>
      ) : (
        <MarginRow columnClassName="pt-3">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{privacyError("not_permitted", lang)}</StatusText>
          </p>
        </MarginRow>
      )}
      <MarginHeading count={rows.length}>{t("queueTitle")}</MarginHeading>
      {rows.length === 0 ? (
        <MarginRow columnClassName="pb-4">
          <p className="text-lead text-mut">{t("queueNone")}</p>
        </MarginRow>
      ) : (
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              <MarginRow margin={<MarginNote strong={fmtDM(r.due_at, lang)}>{late(r) ? <StatusText tone="hot">{t("overdueWord")}</StatusText> : t("dueBy")}</MarginNote>} marginClassName="pt-3" columnClassName="border-t border-line py-3">
                <a href={`/staff/privacy/${r.id}`} className="inline-flex min-h-11 flex-wrap items-baseline gap-x-2 font-serif text-name font-semibold hover:text-pri hover:underline">
                  {kindName(r.kind, lang)}
                  <span className="font-sans text-body font-normal text-mut tabular-nums">{r.enquiry_ref}</span>
                </a>
                <p className="text-mut">
                  {statusName(r.status, lang)}
                  {r.status !== "rejected" && outcomeName(r.outcome, lang) ? `, ${outcomeName(r.outcome, lang)}` : ""}
                </p>
              </MarginRow>
            </li>
          ))}
        </ul>
      )}
    </StaffFrame>
  );
}
