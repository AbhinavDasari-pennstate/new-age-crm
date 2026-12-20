import { Notice } from "../../../../components/leads/notice";
import { TextBox } from "../../../../components/leads/field";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText, type StatusTone } from "../../../../components/ui/status-text";
import { fmtDM, fmtDay, fmtTime } from "../../../../lib/dates";
import type { Lang } from "../../../../lib/messages";
import { istToday, pilotMetrics, type PilotMetrics, type Status } from "../../../../lib/overview-api";
import { ofill, overviewCopy, overviewDone, overviewError, type OverviewKey } from "../../../../lib/overview-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const STATUS: Record<Status, { key: OverviewKey; tone: StatusTone }> = {
  met: { key: "sMet", tone: "ok" },
  not_met: { key: "sNotMet", tone: "warn" },
  no_data: { key: "sNoData", tone: "muted" },
  no_baseline: { key: "sNoBaseline", tone: "muted" },
  too_few: { key: "sTooFew", tone: "muted" },
};
const list = (o: Record<string, number>): string =>
  Object.entries(o)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");

export default async function PilotTargets({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang: Lang = staffLang(session);
  const c = overviewCopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const data = await pilotMetrics(session);
  const frame = (body: React.ReactNode) => (
    <StaffFrame session={session} roles={roles} current="/staff/overview" title={c("pTitle")}>
      <PageHeader title={c("pTitle")} sub={data.granted ? ofill(c("pSub"), { n: data.window.days, time: data.as_of ? fmtTime(data.as_of, lang) : "-" }) : undefined} hideTitleOnPhone />
      <Notice done={overviewDone(q.done, lang)} error={overviewError(q.error, lang)} />
      {body}
    </StaffFrame>
  );

  if (!data.granted) {
    return frame(
      <MarginRow columnClassName="py-4">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{data.code === "mfa_required" ? c("mfa") : c("refused")}</StatusText>
        </p>
      </MarginRow>,
    );
  }
  const d: PilotMetrics = data;
  const word = (s: Status) => (
    <StatusText tone={STATUS[s].tone} className="font-semibold">
      {c(STATUS[s].key)}
    </StatusText>
  );
  const target = (value: string) => <MarginNote strong={value}><span className="block">{c("targetWord")}</span></MarginNote>;
  const a = d.adoption;
  const u = d.unassigned;
  const r = d.first_response;
  const x = d.access;
  const today = istToday(new Date());

  return frame(
    <>
      <MarginHeading>{c("aTitle")}</MarginHeading>
      <MarginRow margin={target(">90%")} columnClassName="pb-3">
        <p data-status="adoption">{word(a.status)}</p>
        <p className="text-note text-mut">{ofill(c("targetIs"), { t: c("aTarget") })}</p>
        {a.rate === null ? (
          <p className="mt-1 text-body">{c("aNone")}</p>
        ) : (
          <>
            <p className="text-name font-semibold" data-figure="adoption-rate">{a.rate}%</p>
            <p>{ofill(c("aRate"), { p: a.rate, n: a.days_counted })}</p>
            <p>{ofill(c("aDays"), { a: a.days_at_target, n: a.days_counted })}</p>
          </>
        )}
        {a.days_closed > 0 ? <p className="mt-1 text-note text-mut">{ofill(c("aClosed"), { n: a.days_closed })}</p> : null}
        <p className="mt-1 text-note text-mut">{c("aDefine")}</p>
        {a.days.length > 0 ? (
          <details className="mt-1">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-pri">{c("aByDay")}</summary>
            <ul className="pb-2">
              {a.days.map((day) => (
                <li key={day.day} className="py-0.5">
                  {fmtDay(day.day, lang)}: {ofill(c("aDay"), { a: day.active, n: day.on_duty })}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </MarginRow>

      <MarginHeading>{c("uTitle")}</MarginHeading>
      <MarginRow margin={target("<1%")} columnClassName="pb-3">
        <p data-status="unassigned">{word(u.status)}</p>
        <p className="text-note text-mut">{ofill(c("targetIs"), { t: c("uTarget") })}</p>
        {u.now_share !== null && u.status !== "too_few" ? (
          <>
            <p className="text-name font-semibold" data-figure="unassigned-now">{u.now_share}%</p>
            <p>{ofill(c("uNow"), { p: u.now_share, a: u.now_unassigned, n: u.now_total })}</p>
          </>
        ) : null}
        {u.status === "too_few" ? <p data-figure="unassigned-count">{ofill(c("uNowCount"), { a: u.now_unassigned, n: u.now_total })}</p> : null}
        {u.peak_share !== null && u.peak_at && u.peak_unassigned !== null && u.peak_total !== null ? (
          <p data-figure="unassigned-peak">{ofill(c("uPeak"), { p: u.peak_share, a: u.peak_unassigned, n: u.peak_total, d: fmtDM(u.peak_at, lang) })}</p>
        ) : null}
        {u.status === "too_few" ? <p>{ofill(c("uTooFew"), { min: u.min_total, n: u.now_total })}</p> : null}
        <p className="mt-1 text-note text-mut">{c("uDefine")}</p>
      </MarginRow>

      <MarginHeading>{c("rTitle")}</MarginHeading>
      <MarginRow margin={target("-50%")} columnClassName="pb-3">
        <p data-status="first-response">{word(r.status)}</p>
        {r.median_minutes !== null ? (
          <>
            <p className="text-name font-semibold" data-figure="median-minutes">{r.median_minutes} {c("minShort")}</p>
            <p>{ofill(c("rMedian"), { m: r.median_minutes, a: r.answered, w: r.not_answered })}</p>
          </>
        ) : (
          <p>{ofill(c("rNoAnswers"), { w: r.not_answered })}</p>
        )}
        {r.baseline ? (
          <>
            <p data-figure="baseline">{ofill(c("rBaseline"), { b: r.baseline.minutes, from: fmtDM(r.baseline.from, lang), to: fmtDM(r.baseline.to, lang) })}</p>
            <p>{r.cut_pct === null ? ofill(c("rTargetOnly"), { t: r.target_minutes ?? "" }) : ofill(c("rTargetLine"), { t: r.target_minutes ?? "", c: r.cut_pct })}</p>
            {r.baseline.note ? <p className="text-note text-mut">{ofill(c("rNote"), { note: r.baseline.note })}</p> : null}
          </>
        ) : (
          <>
            <p className="mt-1" data-figure="no-baseline">{c("rNoBaseline")}</p>
            {d.can_set_baseline ? null : <p className="text-note text-mut">{c("rAskAdmin")}</p>}
          </>
        )}
        <p className="mt-1 text-note text-mut">{c("rDefine")}</p>
        {d.can_set_baseline ? (
          <details className="mt-1" open={!r.baseline}>
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-pri">{c("bfTitle")}</summary>
            <form method="post" action="/staff/overview/pilot/action" className="grid max-w-xl gap-3 pb-2 sm:grid-cols-2">
              <input type="hidden" name="intent" value="baseline" />
              <TextBox label={c("bfMinutes")} name="minutes" type="number" min={1} step="0.1" required defaultValue={r.baseline?.minutes ?? ""} className="sm:col-span-2" />
              <TextBox label={c("bfFrom")} name="from" type="date" max={today} required defaultValue={r.baseline?.from ?? ""} />
              <TextBox label={c("bfTo")} name="to" type="date" max={today} required defaultValue={r.baseline?.to ?? ""} />
              <TextBox label={c("bfNote")} hint={c("bfHint")} name="note" maxLength={200} defaultValue={r.baseline?.note ?? ""} className="sm:col-span-2" />
              <div className="sm:col-span-2">
                <Button type="submit">{c("bfSave")}</Button>
              </div>
            </form>
            {r.baseline ? (
              <form method="post" action="/staff/overview/pilot/action" className="pb-2">
                <input type="hidden" name="intent" value="clear" />
                <Button type="submit" variant="quiet">{c("bfClear")}</Button>
              </form>
            ) : null}
          </details>
        ) : null}
      </MarginRow>

      <MarginHeading>{c("xTitle")}</MarginHeading>
      <MarginRow margin={target("0")} columnClassName="pb-4">
        <p className="text-note text-mut">{ofill(c("targetIs"), { t: c("xTarget") })}</p>
        {x ? (
          <>
            {x.denied_total === 0 && x.privileged_total === 0 ? <p data-figure="access-none">{c("xNone")}</p> : null}
            <p data-figure="denied-total">{ofill(c("xDenied"), { n: x.denied_total })}</p>
            {x.denied_total > 0 ? <p className="text-note text-mut">{ofill(c("xByKind"), { list: list(x.denied_by_kind) })}</p> : null}
            {x.denied_total > 0 ? <p className="text-note text-mut">{ofill(c("xByCode"), { list: list(x.denied_by_code) })}</p> : null}
            {x.repeat_actors.length > 0 ? <p>{ofill(c("xRepeat"), { list: x.repeat_actors.map((p) => `${p.name} ${p.count}`).join(", ") })}</p> : null}
            <p data-figure="privileged-total">{ofill(c("xPriv"), { n: x.privileged_total, b: x.break_glass })}</p>
            <p className="mt-1 text-note text-mut">{c("xReview")}</p>
          </>
        ) : (
          <p data-figure="access-hidden">{c("xHidden")}</p>
        )}
        <p className="mt-1 text-note text-mut">{c("xSuite")}</p>
      </MarginRow>
    </>,
  );
}
