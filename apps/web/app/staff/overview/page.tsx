import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { fmtCount } from "../../../lib/count";
import { fmtTime } from "../../../lib/dates";
import type { Lang } from "../../../lib/messages";
import { overview, parseDays, rangeFor, RANGES, share, type Bottleneck, type OverviewData, type OverviewKind } from "../../../lib/overview-api";
import { ofill, overviewCopy, type OverviewKey } from "../../../lib/overview-copy";
import { api, requireStaff } from "../../../lib/session-server";
import { canOpenStages, StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const RANGE_LABEL: Record<(typeof RANGES)[number], OverviewKey> = { 7: "last7", 30: "last30", 90: "last90" };
const STEPS = [
  { key: "leads", label: "fLeads" },
  { key: "verified", label: "fVerified" },
  { key: "contacted", label: "fContacted" },
  { key: "qualified", label: "fQualified" },
] as const satisfies readonly { key: OverviewKind & keyof OverviewData["current"]; label: OverviewKey }[];

// A figure that opens its list when the person may open lists, and is plain when they may not. The tap target is the whole 44 px line.
function Figure({ n, href, figure }: { n: number; href: string | null; figure: string }) {
  return href && n > 0 ? (
    <a href={href} data-figure={figure} className="inline-flex min-h-11 min-w-11 items-center text-name font-semibold underline underline-offset-4 hover:text-pri">
      {fmtCount(n)}
    </a>
  ) : (
    <span data-figure={figure} className="inline-flex min-h-11 min-w-11 items-center text-name font-semibold">
      {fmtCount(n)}
    </span>
  );
}

export default async function Overview({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const session = await requireStaff();
  const lang: Lang = staffLang(session);
  const c = overviewCopy(lang);
  const q = await searchParams;
  const days = parseDays(q.days);
  const { from, to } = rangeFor(days, new Date());
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const data = await overview(session, from, to);

  if (!data.granted) {
    return (
      <StaffFrame session={session} roles={roles} current="/staff/overview" title={c("overviewTitle")}>
        <PageHeader title={c("overviewTitle")} hideTitleOnPhone />
        <MarginRow columnClassName="py-4">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{data.code === "mfa_required" ? c("mfa") : data.code === "bad_range" ? c("badRange") : c("refused")}</StatusText>
          </p>
        </MarginRow>
      </StaffFrame>
    );
  }

  const listHref = (kind: OverviewKind, stage?: string): string | null =>
    data.can_drill ? `/staff/overview/list?kind=${kind}${stage ? `&stage=${encodeURIComponent(stage)}` : ""}&days=${days}` : null;
  const stageName = (b: Bottleneck): string => (lang === "hi" ? b.name_hi : b.name_en);
  const canSetup = canOpenStages(roles);
  const wide = roles.some((r) => ["DIR", "LDR", "ADM"].includes(r));
  const enquiries = data.current.leads;

  return (
    <StaffFrame session={session} roles={roles} current="/staff/overview" title={c("overviewTitle")}>
      <PageHeader
        title={c("overviewTitle")}
        sub={data.as_of ? ofill(c("asOf"), { time: fmtTime(data.as_of, lang) }) : undefined}
        hideTitleOnPhone
        actions={
          wide ? (
            <a href="/staff/overview/pilot" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">
              {c("pilotLink")}
            </a>
          ) : undefined
        }
      />
      <MarginRow columnClassName="pb-1">
        <p className="text-note text-mut">{c("asOfNote")}</p>
        <nav aria-label={c("period")} className="flex flex-wrap gap-x-5">
          {RANGES.map((d) => (
            <a key={d} href={`/staff/overview?days=${d}`} aria-current={d === days ? "true" : undefined} className={d === days ? "inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-pri underline underline-offset-4" : "inline-flex min-h-11 min-w-11 items-center justify-center hover:underline"}>
              {c(RANGE_LABEL[d])}
            </a>
          ))}
        </nav>
      </MarginRow>

      <MarginHeading>{ofill(c("funnel"), { n: days })}</MarginHeading>
      <MarginRow columnClassName="pb-2">
        <p className="text-mut">{c("funnelSub")}</p>
      </MarginRow>
      {STEPS.map((step) => {
        const now = data.current[step.key];
        const before = data.previous[step.key];
        const undefinedStage = step.key === "qualified" && now === null;
        const delta = now === null || before === null ? null : now - before;
        return (
          <MarginRow
            key={step.key}
            marginClassName="wrap-anywhere"
            margin={
              undefinedStage || delta === null ? undefined : (
                <MarginNote strong={delta === 0 ? c("same") : delta > 0 ? `+${fmtCount(delta)}` : fmtCount(delta)}>
                  <span className="block">{ofill(c("wasN"), { n: fmtCount(before ?? 0) })}</span>
                </MarginNote>
              )
            }
            columnClassName="border-t border-line py-2"
          >
            <p className="text-note text-mut">{c(step.label)}</p>
            {undefinedStage ? (
              <>
                <p data-figure={step.key} className="text-body text-mut">{c("qualifiedUndefined")}</p>
                {canSetup ? (
                  <a href="/staff/setup/stages" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">
                    {c("qualifiedSetup")}
                  </a>
                ) : (
                  <p className="text-note text-mut">{c("qualifiedAsk")}</p>
                )}
              </>
            ) : (
              <>
                <Figure n={now ?? 0} href={listHref(step.key)} figure={step.key} />
                {step.key !== "leads" && enquiries > 0 && now !== null ? <p className="text-note text-mut">{ofill(c("shareOf"), { p: share(now, enquiries) ?? 0 })}</p> : null}
                {step.key === "leads" && enquiries === 0 ? <p className="text-note text-mut">{c("noEnquiries")}</p> : null}
              </>
            )}
          </MarginRow>
        );
      })}

      <MarginHeading>{c("draftsTitle")}</MarginHeading>
      <MarginRow columnClassName="py-1">
        <p className="text-mut">{c("draftsSub")}</p>
        {data.drafts.abandoned > 0 ? (
          <>
            <p data-figure="drafts" className="flex min-h-11 items-center text-name font-semibold">{share(data.drafts.recovered, data.drafts.abandoned)}%</p>
            <p className="text-note text-mut">{ofill(c("draftsOf"), { n: fmtCount(data.drafts.recovered), m: fmtCount(data.drafts.abandoned) })}</p>
          </>
        ) : (
          <p data-figure="drafts" className="text-mut">{c("draftsNone")}</p>
        )}
      </MarginRow>

      <MarginHeading>{c("alerts")}</MarginHeading>
      <MarginRow columnClassName="py-1">
        <dl className="flex flex-wrap gap-x-8 gap-y-1">
          <div>
            <dt className="text-note text-mut">{c("aUntouched")}</dt>
            <dd><Figure n={data.alerts.untouched} href={listHref("untouched")} figure="untouched" /></dd>
          </div>
          <div>
            <dt className="text-note text-mut">{c("aUnassigned")}</dt>
            <dd><Figure n={data.alerts.unassigned} href={listHref("unassigned")} figure="unassigned" /></dd>
          </div>
        </dl>
      </MarginRow>

      <MarginHeading>{c("bottleneck")}</MarginHeading>
      <MarginRow columnClassName="pb-2">
        <p className="text-mut">{c("bottleneckSub")}</p>
      </MarginRow>
      {data.bottleneck.length === 0 ? (
        <MarginRow columnClassName="border-t border-line py-3">
          <p className="text-mut" data-figure="no-stages">{c("noStagesYet")}</p>
          {canSetup ? (
            <a href="/staff/setup/stages" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">
              {c("stagesLink")}
            </a>
          ) : null}
        </MarginRow>
      ) : (
        <ol>
          {data.bottleneck.map((b) => (
            <li key={b.code} data-stage={b.code}>
              <MarginRow
                margin={
                  b.median_days === null ? undefined : (
                    <MarginNote strong={ofill(c("daysShort"), { n: b.median_days })}>
                      <span className="block">{c("medianWait")}</span>
                    </MarginNote>
                  )
                }
                columnClassName="border-t border-line py-2"
              >
                <p className="font-serif text-name font-semibold">{stageName(b)}</p>
                <p className="flex flex-wrap items-center gap-x-4">
                  {b.stuck === null ? (
                    <span className="inline-flex min-h-11 items-center text-mut" data-figure={`no-target-${b.code}`}>{c("noTarget")}</span>
                  ) : listHref("stuck", b.code) && b.stuck > 0 ? (
                    <a href={listHref("stuck", b.code) ?? "#"} data-figure={`stuck-${b.code}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 hover:text-pri">
                      {ofill(c("stuckN"), { n: fmtCount(b.stuck), t: b.target_days ?? 0 })}
                    </a>
                  ) : (
                    <span className="inline-flex min-h-11 items-center" data-figure={`stuck-${b.code}`}>{ofill(c("stuckN"), { n: fmtCount(b.stuck), t: b.target_days ?? 0 })}</span>
                  )}
                  {listHref("waiting", b.code) && b.waiting > 0 ? (
                    <a href={listHref("waiting", b.code) ?? "#"} data-figure={`waiting-${b.code}`} className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-pri">
                      {ofill(c("waitingN"), { n: fmtCount(b.waiting) })}
                    </a>
                  ) : (
                    <span className="inline-flex min-h-11 items-center text-mut" data-figure={`waiting-${b.code}`}>{b.waiting === 0 ? c("noOneWaiting") : ofill(c("waitingN"), { n: fmtCount(b.waiting) })}</span>
                  )}
                </p>
                {b.stuck === null && canSetup ? (
                  <a href="/staff/setup/stages" className="inline-flex min-h-11 items-center text-note font-semibold text-pri underline underline-offset-4">
                    {c("setTarget")}
                  </a>
                ) : null}
              </MarginRow>
            </li>
          ))}
        </ol>
      )}
    </StaffFrame>
  );
}
