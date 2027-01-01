import type { ReactNode } from "react";
import { TextBox } from "../../../components/leads/field";
import { Button } from "../../../components/ui/button";
import { MarginHeading, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { communications, failureLines, isEmpty, minutesText, parseRange, percent, PRESETS, type ChannelFigures, type CommsData, type Preset } from "../../../lib/communications-api";
import { kfill, ktext, type CommsKey } from "../../../lib/communications-copy";
import { fmtCount } from "../../../lib/count";
import { fmtDate } from "../../../lib/dates";
import type { Lang } from "../../../lib/messages";
import { api, requireStaff } from "../../../lib/session-server";
import { notOnPhone, StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const PRESET_LABEL: Record<Preset, CommsKey> = { 1: "today", 7: "last7", 30: "last30", 90: "last90" };

type Cell = { value: ReactNode; share?: string; before: number | null };
type Row = { key: string; label: CommsKey; cell: (c: ChannelFigures, channel: string) => Cell };

// One cell of the table. A null from the database is not measured and is never shown as 0.
function rows(k: (key: CommsKey) => string): Row[] {
  const num = (n: number | null, previous: number | null): Cell => (n === null ? { value: <span className="text-note text-mut">{k("notMeasured")}</span>, before: null } : { value: fmtCount(n), before: previous });
  const share = (part: number, whole: number, of: CommsKey, nothing: CommsKey): string => {
    const p = percent(part, whole);
    return p === null ? k(nothing) : kfill(k(of), { p });
  };
  return [
    { key: "sent", label: "sent", cell: (c) => num(c.sent, null) },
    { key: "delivered", label: "delivered", cell: (c) => ({ ...num(c.delivered, null), share: share(c.delivered, c.sent, "ofSent", "nothingSent") }) },
    { key: "no-report", label: "noReport", cell: (c) => num(Math.max(0, c.sent - c.delivered - c.failed), null) },
    { key: "read", label: "read", cell: (c) => ({ ...num(c.read, null), share: c.read === null ? undefined : share(c.read, c.delivered, "ofDelivered", "nothingDelivered") }) },
    { key: "replied", label: "replied", cell: (c) => num(c.replied, null) },
    { key: "failed", label: "failed", cell: (c) => ({ ...num(c.failed, null), share: share(c.failed, c.sent, "ofSent", "nothingSent") }) },
    { key: "opt-outs", label: "optOuts", cell: (c) => num(c.opt_outs, null) },
    {
      key: "template-refused",
      label: "templateRefused",
      cell: (c, channel) => (channel === "sms" ? num(c.template_refused, null) : { value: <span className="text-note text-mut">{k("notApplicable")}</span>, before: null }),
    },
  ];
}

// The figures of the same row a period earlier.
const EARLIER: Record<string, (c: ChannelFigures) => number | null> = {
  sent: (c) => c.sent,
  delivered: (c) => c.delivered,
  "no-report": (c) => Math.max(0, c.sent - c.delivered - c.failed),
  read: (c) => c.read,
  replied: (c) => c.replied,
  failed: (c) => c.failed,
  "opt-outs": (c) => c.opt_outs,
  "template-refused": (c) => c.template_refused,
};

// One table: a column per channel. On a phone each row puts its name over the three figures, so nothing scrolls sideways.
function Figures({ data, lang }: { data: CommsData; lang: Lang }) {
  const k = (key: CommsKey) => ktext(lang, key);
  return (
    <table role="table" className="block w-full text-lead tabular-nums md:table">
      <caption className="sr-only">{k("caption")}</caption>
      <thead role="rowgroup" className="block md:table-header-group">
        <tr role="row" className="grid grid-cols-3 gap-x-2 md:table-row">
          <th role="columnheader" scope="col" className="sr-only md:not-sr-only md:table-cell md:w-2/5">
            <span className="sr-only">{k("figure")}</span>
          </th>
          {data.channels.map((c) => (
            <th role="columnheader" key={c.channel} scope="col" className="py-1 text-right text-small font-semibold md:table-cell md:px-2">
              {k(c.channel)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="block md:table-row-group">
        {rows(k).map((row) => (
          <tr role="row" key={row.key} className="grid grid-cols-3 gap-x-2 border-t border-line py-2 md:table-row md:py-0">
            <th role="rowheader" scope="row" className="col-span-3 text-left text-small font-semibold md:table-cell md:border-t md:border-line md:py-2 md:align-top">
              {k(row.label)}
            </th>
            {data.channels.map(({ channel, current, previous }) => {
              const cell = row.cell(current, channel);
              const before = EARLIER[row.key]!(previous);
              return (
                <td role="cell" key={channel} data-figure={`${row.key}-${channel}`} className="min-w-0 text-right wrap-anywhere md:table-cell md:border-t md:border-line md:px-2 md:py-2 md:align-top">
                  <span className="block text-name font-semibold">{cell.value}</span>
                  {cell.share ? <span className="block text-note text-mut">{cell.share}</span> : null}
                  {before === null || (row.key === "template-refused" && channel !== "sms") ? null : <span className="block text-note text-mut">{kfill(k("before"), { n: fmtCount(before) })}</span>}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function Communications({ searchParams }: { searchParams: Promise<{ days?: string; from?: string; to?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const k = (key: CommsKey) => ktext(lang, key);
  const range = parseRange(await searchParams, new Date());
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const data = await communications(session, range.from, range.to);
  const frame = (children: ReactNode, sub?: string) => (
    // A phone's top bar has no room for the long word: it says Messages there, as the phone bar does.
    <StaffFrame session={session} roles={roles} current="/staff/communications" title={k("navShort")}>
      <PageHeader
        title={k("title")}
        sub={sub}
        hideTitleOnPhone
        actions={
          notOnPhone(roles, "overview") ? (
            <a href="/staff/overview" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4 lg:hidden">
              {k("overview")}
            </a>
          ) : undefined
        }
      />
      {children}
    </StaffFrame>
  );
  const status = (words: string) => (
    <MarginRow columnClassName="py-4">
      <p role="status" className="text-lead">
        <StatusText tone="warn">{words}</StatusText>
      </p>
    </MarginRow>
  );

  if (!data.granted && data.code !== "bad_range") return frame(status(data.code === "mfa_required" ? k("mfa") : k("refused")));

  const bad = range.bad || !data.granted;
  const found = !bad && data.granted ? data : null;
  const pickers = (
    <MarginRow columnClassName="pb-2">
      <nav aria-label={k("period")} className="flex flex-wrap gap-x-5">
        {PRESETS.map((d) => (
          <a key={d} href={`/staff/communications?days=${d}`} aria-current={d === range.preset ? "true" : undefined} className={d === range.preset ? "inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-pri underline underline-offset-4" : "inline-flex min-h-11 min-w-11 items-center justify-center hover:underline"}>
            {k(PRESET_LABEL[d])}
          </a>
        ))}
      </nav>
      <form method="get" action="/staff/communications" className="flex flex-wrap items-end gap-2">
        <TextBox name="from" type="date" label={k("from")} required defaultValue={range.preset === null && !range.bad ? range.from : ""} />
        <TextBox name="to" type="date" label={k("to")} required defaultValue={range.preset === null && !range.bad ? range.to : ""} />
        <Button type="submit">{k("show")}</Button>
      </form>
    </MarginRow>
  );

  if (!found) return frame(<>{pickers}{status(k("badRange"))}</>);

  const { days, from, to } = found.range;
  const span = kfill(k("span"), { from: fmtDate(`${from}T12:00:00+05:30`, lang), to: fmtDate(`${to}T12:00:00+05:30`, lang) });
  const compared = days === 1 ? k("comparedDay") : kfill(k("comparedDays"), { n: fmtCount(days) });

  if (isEmpty(found))
    return frame(
      <>
        {pickers}
        <MarginRow columnClassName="py-4">
          <p data-figure="nothing" className="text-lead">{k("nothing")}</p>
        </MarginRow>
      </>,
      span,
    );

  const failing = found.channels.filter((c) => c.top_failures.length > 0);
  const { current, previous } = found.reply_time;

  return frame(
    <>
      {pickers}
      <MarginHeading>{k("byChannel")}</MarginHeading>
      <MarginRow columnClassName="pb-2">
        <p className="text-note text-mut">{compared}</p>
        <Figures data={found} lang={lang} />
        <p className="pt-2 text-note text-mut">{k("ownChecks")}</p>
      </MarginRow>

      {failing.length > 0 ? (
        <>
          <MarginHeading>{k("whyFailed")}</MarginHeading>
          {failing.map((c) => (
            <MarginRow key={c.channel} columnClassName="border-t border-line py-2">
              <h3 className="text-small font-semibold">{k(c.channel)}</h3>
              <ul data-why={c.channel}>
                {failureLines(lang, c.top_failures, c.current.failed).map((f) => (
                  <li key={f.words}>{kfill(k("whyLine"), { words: f.words, n: fmtCount(f.n) })}</li>
                ))}
              </ul>
            </MarginRow>
          ))}
        </>
      ) : null}

      <MarginHeading>{k("replyTitle")}</MarginHeading>
      <MarginRow columnClassName="py-1">
        {current.answered + current.waiting === 0 ? (
          <p data-figure="reply-time" className="text-mut">{k("nobodyWrote")}</p>
        ) : (
          <>
            {current.median_minutes === null ? (
              <p data-figure="reply-time" className="text-mut">{k("noneAnswered")}</p>
            ) : (
              <>
                <p className="text-note text-mut">{k("median")}</p>
                <p data-figure="reply-time" className="text-name font-semibold">{minutesText(lang, current.median_minutes)}</p>
                {previous.median_minutes === null ? null : <p className="text-note text-mut">{kfill(k("before"), { n: minutesText(lang, previous.median_minutes) })}</p>}
              </>
            )}
            <p data-figure="waits">{kfill(k("waits"), { a: fmtCount(current.answered), w: fmtCount(current.waiting) })}</p>
          </>
        )}
        <p className="text-note text-mut">{k("roundClock")}</p>
      </MarginRow>
    </>,
    span,
  );
}
