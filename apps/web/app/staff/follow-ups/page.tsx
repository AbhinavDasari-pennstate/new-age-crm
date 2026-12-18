import { istWeek, istWeekday } from "@newage/core/leads";
import { Notice } from "../../../components/leads/notice";
import { Button } from "../../../components/ui/button";
import { Figures } from "../../../components/ui/figures";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { fmtDay, fmtTime, fmtWeekday, lateText } from "../../../lib/dates";
import { followUpSummary, listFollowUps, type FollowUpRow } from "../../../lib/leads-api";
import { contactCrypto } from "../../../lib/leads-crypto";
import { copy, doneNotice, errorNotice } from "../../../lib/leads-copy";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";
import { openNote } from "@newage/core/leads";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const VIEWS = ["overdue", "today", "upcoming", "week"] as const;
type View = (typeof VIEWS)[number];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function noteOf(f: FollowUpRow): Promise<string | null> {
  if (!f.note_enc) return null;
  try {
    return await openNote((await contactCrypto()).env, f.subject_id, f.note_enc);
  } catch {
    return null;
  }
}

export default async function FollowUps({ searchParams }: { searchParams: Promise<{ view?: string; on?: string; done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = copy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const summary = await followUpSummary(session);
  const view: View = VIEWS.find((v) => v === q.view) ?? ((summary?.overdue ?? 0) > 0 ? "overdue" : "today");
  const now = new Date();
  const anchor = q.on && DAY.test(q.on) ? new Date(`${q.on}T12:00:00Z`) : now;
  const week = istWeek(anchor);
  const rows = view === "week" ? await listFollowUps(session, "range", week.from.toISOString(), week.to.toISOString()) : await listFollowUps(session, view);
  const withNotes = await Promise.all(rows.map(async (f) => ({ f, note: await noteOf(f) })));
  const here = `/staff/follow-ups?view=${view}${view === "week" && q.on ? `&on=${q.on}` : ""}`;
  const step = (days: number): string => new Date(anchor.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const discipline = summary && summary.due_30d > 0 ? `${Math.round((summary.on_time_30d / summary.due_30d) * 100)}%` : "-";

  const tabs: { v: View; label: string; n?: number }[] = [
    { v: "overdue", label: c("fuOverdue"), ...(summary ? { n: summary.overdue } : {}) },
    { v: "today", label: c("fuToday"), ...(summary ? { n: summary.today } : {}) },
    { v: "upcoming", label: c("fuUpcoming"), ...(summary ? { n: summary.upcoming } : {}) },
    { v: "week", label: c("fuWeek") },
  ];

  const item = ({ f, note }: { f: FollowUpRow; note: string | null }) => {
    const late = new Date(f.due_at).getTime() < now.getTime();
    return (
      <li key={f.id}>
        <MarginRow
          margin={
            <MarginNote strong={fmtTime(f.due_at, lang)}>
              {view !== "today" ? <span className="block">{fmtDay(f.due_at, lang)}</span> : null}
              {late ? <span className="block text-note text-hot">{lateText(f.due_at, now, lang)}</span> : null}
            </MarginNote>
          }
          columnClassName="border-t border-line py-3"
        >
          <div className="grid gap-x-4 gap-y-1 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
            <div className="min-w-0">
              <a href={`/staff/leads/${f.lead_id}`} className="inline-flex min-h-11 items-center font-serif text-name font-semibold hover:text-pri hover:underline">{f.lead_name}</a>
              <span className="ml-2 text-note text-mut">{f.phone_masked ?? ""}</span>
              {note ? <p className="text-mut">{note}</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <form method="post" action="/staff/follow-ups/action">
                <input type="hidden" name="task" value={f.id} />
                <input type="hidden" name="back" value={here} />
                <Button type="submit" name="intent" value="done" variant="primary">{c("fuDone")}</Button>
              </form>
              <form method="post" action="/staff/follow-ups/action">
                <input type="hidden" name="task" value={f.id} />
                <input type="hidden" name="back" value={here} />
                <input type="hidden" name="was" value={f.due_at} />
                <input type="hidden" name="days" value="1" />
                <Button type="submit" name="intent" value="move">{c("fuTomorrow")}</Button>
              </form>
            </div>
          </div>
        </MarginRow>
      </li>
    );
  };

  return (
    <StaffFrame session={session} roles={roles} current="/staff/follow-ups" title={c("fuPageTitle")}>
      <PageHeader title={c("fuPageTitle")} hideTitleOnPhone />
      <Notice done={doneNotice(q.done, lang)} error={errorNotice(q.error, lang)} />
      {summary ? (
        <MarginRow columnClassName="pb-2">
          <div className="grid gap-x-8 sm:grid-cols-4">
            <Figures items={[{ value: summary.overdue, label: c("fuOverdue"), urgent: summary.overdue > 0, href: "/staff/follow-ups?view=overdue" }]} />
            <Figures items={[{ value: summary.today, label: c("fuToday"), href: "/staff/follow-ups?view=today" }]} />
            <Figures items={[{ value: summary.upcoming, label: c("fuUpcoming"), href: "/staff/follow-ups?view=upcoming" }]} />
            <Figures items={[{ value: discipline, label: c("fuDiscipline"), compare: summary.due_30d === 0 ? c("fuNoDiscipline") : undefined }]} />
          </div>
        </MarginRow>
      ) : null}
      <MarginRow columnClassName="pt-1">
        <nav aria-label={c("fuPageTitle")} className="flex flex-wrap gap-x-5">
          {tabs.map((t) => (
            <a key={t.v} href={`/staff/follow-ups?view=${t.v}`} aria-current={t.v === view ? "true" : undefined} className={t.v === view ? "inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-pri underline underline-offset-4" : "inline-flex min-h-11 min-w-11 items-center justify-center hover:underline"}>
              {t.label}
              {t.n !== undefined ? <span className="ml-1 text-mut">{t.n}</span> : null}
            </a>
          ))}
        </nav>
      </MarginRow>

      {view === "week" ? (
        <>
          <MarginRow columnClassName="flex flex-wrap items-center gap-4 pb-1">
            <a href={`/staff/follow-ups?view=week&on=${step(-7)}`} className="inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-pri hover:underline">{c("fuPrevWeek")}</a>
            <span className="text-mut">{fmtDay(week.days[0] as Date, lang)} - {fmtDay(week.days[6] as Date, lang)}</span>
            <a href={`/staff/follow-ups?view=week&on=${step(7)}`} className="inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-pri hover:underline">{c("fuNextWeek")}</a>
            <a href="/staff/follow-ups?view=week" className="inline-flex min-h-11 min-w-11 items-center justify-center text-mut hover:underline">{c("fuThisWeek")}</a>
          </MarginRow>
          {week.days.map((d) => {
            const dayRows = withNotes.filter(({ f }) => fmtDay(f.due_at, "en") === fmtDay(d, "en"));
            return (
              <section key={d.toISOString()} aria-label={fmtDay(d, lang)} data-weekday={istWeekday(d)}>
                <MarginHeading count={dayRows.length}>{fmtWeekday(d, lang)} {fmtDay(d, lang).replace(/^\S+\s/, "")}</MarginHeading>
                {dayRows.length > 0 ? <ul>{dayRows.map(item)}</ul> : null}
              </section>
            );
          })}
        </>
      ) : withNotes.length === 0 ? (
        <MarginRow columnClassName="py-6">
          <p className="text-lead text-mut">{c("fuNoneHere")}</p>
        </MarginRow>
      ) : (
        <ul>{withNotes.map(item)}</ul>
      )}
    </StaffFrame>
  );
}
