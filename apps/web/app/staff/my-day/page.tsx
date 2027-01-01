import { suggest, type RuleCode, type Suggestion } from "@newage/core/nba";
import { Notice } from "../../../components/leads/notice";
import { EnableReminders } from "../../../components/my-day/enable-reminders";
import { Button } from "../../../components/ui/button";
import { Figures } from "../../../components/ui/figures";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { MarginItem, MarginList } from "../../../components/ui/margin-list";
import { fmtCount } from "../../../lib/count";
import { vapidPublicKey } from "../../../lib/config";
import { fmtDate, fmtDM, fmtTime, lateText } from "../../../lib/dates";
import { fullName } from "../../../lib/leads-api";
import { text as leadsText } from "../../../lib/leads-copy";
import { myDay, mySummary, teamStrip, type MyDayRow } from "../../../lib/myday-api";
import { doneText, errorText, mcopy, mfill, type MyDayKey } from "../../../lib/myday-copy";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";
import type { Lang } from "../../../lib/messages";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const DAY = 86_400_000;
const REASONS = ["already_done", "wrong_time", "not_relevant", "asked_not_to_contact", "other"] as const;

function sentence(s: Suggestion | null, row: MyDayRow, lang: Lang): string {
  const c = mcopy(lang);
  if (!s) return c("sugNothing");
  switch (s.rule) {
    case "follow_up_overdue": return c("sugOverdue");
    case "follow_up_today": return mfill(c("sugToday"), { time: row.next_due_at ? fmtTime(row.next_due_at, lang) : "" });
    // From two days on, hours stop being a useful number ("52 hours ago").
    case "call_new": return (s.hours ?? 0) >= 48 ? mfill(c("sugCallNewDays"), { d: Math.floor((s.hours ?? 0) / 24) }) : mfill(c("sugCallNew"), { h: s.hours ?? 0 });
    case "quiet": return mfill(c("sugQuiet"), { d: s.days ?? 0 });
    case "chase_fee": return mfill(c("sugChaseFee"), { date: row.fee_due_at ? fmtDM(row.fee_due_at, lang) : "" });
    case "remind_draft": return mfill(c("sugRemindDraft"), { d: s.days ?? 0 });
  }
}

export default async function MyDay({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = mcopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const [day, summary, team] = await Promise.all([myDay(session), mySummary(session), teamStrip(session)]);
  const now = new Date();
  const push = vapidPublicKey();

  // A lead whose only suggestion was set aside, and that nothing else suggests, leaves the page until the setting-aside runs out.
  const hidden = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const rows = (day?.rows ?? []).flatMap((row) => {
    const s = day ? suggest({ verifiedAt: row.verified_at, createdAt: row.created_at, lastContactAt: row.last_contact_at, nextDueAt: row.next_due_at, draftSince: row.draft_since, feeDueAt: row.fee_due_at }, day.rules, now, row.dismissed) : null;
    const setAside = row.dismissed.some((d) => now.getTime() - Date.parse(d.at) < (day?.rules.params.dismiss_days ?? 0) * DAY);
    if (s === null && setAside) {
      hidden[row.g]++;
      return [];
    }
    return [{ row, s }];
  });
  const counts = day ? { 1: day.counts.overdue - hidden[1], 2: day.counts.today - hidden[2], 3: day.counts.drafts - hidden[3], 4: day.counts.quiet - hidden[4] } : { 1: 0, 2: 0, 3: 0, 4: 0 };
  const groups: { g: 1 | 2 | 3 | 4; title: string }[] = [
    { g: 1, title: c("mdOverdue") },
    { g: 2, title: c("mdToday") },
    { g: 3, title: c("mdDrafts") },
    { g: 4, title: mfill(c("mdQuiet"), { d: day?.rules.params.quiet_days ?? 3 }) },
  ];
  // The row to start with and the one that opens: never a person who took back the counselling contact (the line says why, the row stays in its group).
  const first = rows.find((x) => !x.row.contact_withdrawn_at);
  const shown = rows.length;
  const waiting = day ? counts[1] + counts[2] + counts[3] + counts[4] - shown : 0;

  const margin = ({ row, s }: { row: MyDayRow; s: Suggestion | null }) => {
    if (row.g === 3) {
      // The date the suggestion rests on; a fee comes first when both are there.
      const fee = s?.rule !== "remind_draft" && row.fee_due_at !== null;
      return <MarginNote strong={fmtDM((fee ? row.fee_due_at : row.draft_since) as string, lang)}>{c(fee ? "marginFeeDue" : "marginDraft")}</MarginNote>;
    }
    if (row.g === 4) {
      const at = row.last_contact_at ?? row.created_at;
      return <MarginNote strong={fmtDM(at, lang)}>{row.last_contact_at ? c("marginLastContact") : c("marginEnquiry")}</MarginNote>;
    }
    const due = row.next_due_at as string;
    const sameDay = fmtDM(due, "en") === fmtDM(now, "en");
    return (
      <MarginNote strong={fmtTime(due, lang)}>
        {sameDay ? null : <span className="block">{fmtDM(due, lang)}</span>}
        <span className="block">{lateText(due, now, lang)}</span>
      </MarginNote>
    );
  };

  const actions = ({ row, s }: { row: MyDayRow; s: Suggestion | null }) => {
    const rule: RuleCode | null = s?.rule ?? null;
    return (
      <>
        {/* A person who took back "Contact me about my enquiry" is not called: a line with the date stands where Call now was. */}
        {row.contact_withdrawn_at ? (
          <p data-testid="calls-off" className="col-span-full flex min-h-11 items-center px-0! text-ink md:basis-full md:px-0!">{mfill(leadsText(lang, "callsOff"), { date: fmtDate(row.contact_withdrawn_at, lang) })}</p>
        ) : (
          <Button variant="primary" icon="phone" asChild>
            <a href={`/staff/leads/${row.lead_id}#contact`}>{c("actCallNow")}</a>
          </Button>
        )}
        <Button asChild>
          <a href={`/staff/leads/${row.lead_id}#outcome`}>{c("actLogOutcome")}</a>
        </Button>
        {/* A snooze moves the follow-up, so it needs one. A lead with only a suggestion has Not now instead. */}
        {rule && row.task_id ? (
          <form method="post" action="/staff/my-day/action" className="contents">
            <input type="hidden" name="intent" value="snooze" />
            <input type="hidden" name="lead" value={row.lead_id} />
            <input type="hidden" name="rule" value={rule} />
            <input type="hidden" name="task" value={row.task_id} />
            <Button type="submit">{c("actSnooze")}</Button>
          </form>
        ) : null}
        {rule ? (
          <>
            {/* The button stays where it is; the reasons open under the whole row, lined up with Call now (peer-open: the form after it). */}
            <details className="peer px-0! md:px-0!">
              <summary className="inline-flex h-12 w-full min-w-11 cursor-pointer list-none items-center justify-center rounded-na border border-line2 bg-paper font-semibold text-ink md:h-11 md:w-auto md:px-3.5 [&::-webkit-details-marker]:hidden">{c("actNotNow")}</summary>
            </details>
            <form method="post" action="/staff/my-day/action" className="col-span-full hidden gap-1 px-0! peer-open:grid md:basis-full md:px-0!">
              <input type="hidden" name="intent" value="dismiss" />
              <input type="hidden" name="lead" value={row.lead_id} />
              <input type="hidden" name="rule" value={rule} />
              <p className="text-small font-semibold text-ink">{c("dismissWhy")}</p>
              {REASONS.map((r) => (
                <Button key={r} type="submit" name="reason" value={r} variant="quiet">
                  {c(`dr_${r}` as MyDayKey)}
                </Button>
              ))}
            </form>
          </>
        ) : null}
      </>
    );
  };

  const brief = summary
    ? [
        { value: summary.overdue, label: c("mdFigOverdue"), urgent: summary.overdue > 0, href: "/staff/follow-ups?view=overdue" },
        { value: summary.due_today, label: c("mdFigToday"), href: "/staff/follow-ups?view=today" },
        { value: summary.new_waiting, label: c("mdFigWaiting") },
        { value: summary.first_response_minutes === null ? <span className="font-sans text-body font-normal text-mut">{c("mdFigNone")}</span> : mfill(c("mdMinutes"), { n: summary.first_response_minutes }), label: c("mdFigFirst"), compare: summary.first_response_minutes === null ? undefined : c("mdFigFirstSub") },
      ]
    : [];

  return (
    <StaffFrame session={session} roles={roles} current="/staff/my-day" title={c("mdTitle")}>
      <PageHeader title={c("mdTitle")} sub={first ? mfill(c("mdStart"), { name: fullName(first.row) }) : undefined} hideTitleOnPhone />
      <Notice done={doneText(q.done, lang)} error={errorText(q.error, lang)} />
      {day === null ? (
        <MarginRow columnClassName="py-4">
          <p role="status" className="text-lead">{c("mdNeedMfa")}</p>
          <Button variant="quiet" asChild>
            <a href="/staff/mfa">{c("mdNoMfaLink")}</a>
          </Button>
        </MarginRow>
      ) : null}
      {push ? (
        <MarginRow columnClassName="pb-1">
          <EnableReminders
            publicKey={push}
            lang={lang}
            labels={{ on: c("remOn"), note: c("remNote"), done: c("remDone"), off: c("remOff"), blocked: c("remBlocked"), unsupported: c("remUnsupported"), failed: c("remFailed") }}
          />
        </MarginRow>
      ) : null}

      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="xl:col-start-1 xl:row-start-1">
          {day && shown === 0 ? (
            <MarginRow columnClassName="py-6">
              <p className="text-lead text-mut">{c("mdEmpty")}</p>
              <Button variant="quiet" asChild>
                <a href="/staff/leads">{c("mdOpenLeads")}</a>
              </Button>
            </MarginRow>
          ) : null}
          <MarginList defaultOpen={first?.row.lead_id}>
            {groups.map(({ g, title }) => {
              const here = rows.filter((x) => x.row.g === g);
              return here.length === 0 ? null : (
                <section key={g} aria-label={title}>
                  <MarginHeading count={counts[g]}>{title}</MarginHeading>
                  {here.map((x) => (
                    <MarginItem
                      key={x.row.lead_id}
                      value={x.row.lead_id}
                      margin={margin(x)}
                      name={fullName(x.row)}
                      line={[(x.row.g !== 1 && x.row.g !== 2) ? null : x.row.task_kind === "application_draft" ? c("taskDraft") : x.row.task_kind === "application_fee" ? c("taskFee") : null, x.row.contact_withdrawn_at ? c("sugNothing") : sentence(x.s, x.row, lang)].filter(Boolean).join(" ")}
                      context={x.row.programmes ?? undefined}
                      detail={[x.row.phone_masked, x.row.enquiry_ref].filter(Boolean).join(" · ")}
                      actions={actions(x)}
                    />
                  ))}
                </section>
              );
            })}
          </MarginList>
          {waiting > 0 ? (
            <MarginRow columnClassName="py-3">
              <p className="text-note text-mut">{mfill(c("mdMore"), { n: fmtCount(waiting) })}</p>
            </MarginRow>
          ) : null}
        </div>

        <aside aria-label={c("mdBrief")} className="pl-[calc(var(--mw)+var(--col-pl))] pr-[var(--col-pr)] pb-6 xl:col-start-2 xl:row-start-1 xl:pl-0 xl:pt-3">
          {brief.length > 0 ? (
            <>
              <h2 className="pt-5 pb-1 font-serif text-section font-semibold text-pri xl:pt-0">{c("mdBrief")}</h2>
              <Figures items={brief} />
            </>
          ) : null}
          {team ? (
            <>
              <h2 className="pt-6 pb-1 font-serif text-section font-semibold text-pri">{c("teamTitle")}</h2>
              {team.length === 0 ? (
                <p className="border-t border-rule py-3 text-mut">{c("teamNone")}</p>
              ) : (
                <ul>
                  {team.map((m) => (
                    <li key={m.staff_id} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-rule py-3">
                      <span className="font-semibold">{m.name}</span>
                      <span className="text-small text-mut">
                        {mfill(c("teamOverdue"), { n: fmtCount(m.overdue) })}
                        {m.first_response_minutes === null ? "" : `, ${mfill(c("teamFirst"), { n: m.first_response_minutes })}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </aside>
      </div>
    </StaffFrame>
  );
}
