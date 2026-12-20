import { MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { fmtCount } from "../../../../lib/count";
import { fmtDM } from "../../../../lib/dates";
import type { Lang } from "../../../../lib/messages";
import { listStages } from "../../../../lib/leads-api";
import { overviewDrill, parseDays, parseKind, rangeFor } from "../../../../lib/overview-api";
import { listTitle, ofill, overviewCopy } from "../../../../lib/overview-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const PAGE = 50;

// The people behind one figure of the Overview: a name, a reference, the stage and the counsellor, never a number or an address. The database says
// who may open a list (the leadership viewer and the DPO may not) and drops what the person cannot read.
export default async function OverviewList({ searchParams }: { searchParams: Promise<{ kind?: string; stage?: string; days?: string; offset?: string }> }) {
  const session = await requireStaff();
  const lang: Lang = staffLang(session);
  const c = overviewCopy(lang);
  const q = await searchParams;
  const kind = parseKind(q.kind) ?? "leads";
  const stage = typeof q.stage === "string" && /^[a-z][a-z0-9_]{0,30}$/.test(q.stage) ? q.stage : null;
  const days = parseDays(q.days);
  const offset = Math.max(0, Math.min(100_000, Number.parseInt(q.offset ?? "0", 10) || 0));
  const { from, to } = rangeFor(days, new Date());
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const [data, stages] = await Promise.all([overviewDrill(session, { kind, stage, from, to, limit: PAGE, offset }), listStages(session).catch(() => [])]);
  const stageLabel = stage ? (stages.find((s) => s.code === stage)?.[lang === "hi" ? "name_hi" : "name_en"] ?? stage) : "";
  const title = listTitle(lang, kind, stageLabel);
  const back = `/staff/overview?days=${days}`;
  const perStage = kind === "waiting" || kind === "stuck";
  const link = (o: number): string => `/staff/overview/list?kind=${kind}${stage ? `&stage=${encodeURIComponent(stage)}` : ""}&days=${days}${o > 0 ? `&offset=${o}` : ""}`;

  return (
    <StaffFrame session={session} roles={roles} current="/staff/overview" title={title}>
      <PageHeader title={title} hideTitleOnPhone />
      <MarginRow columnClassName="pb-1">
        <a href={back} className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">
          {c("back")}
        </a>
      </MarginRow>
      {!data.granted ? (
        <MarginRow columnClassName="py-4">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{data.code === "no_drill" ? c("noDrill") : data.code === "mfa_required" ? c("mfa") : data.code === "bad_range" ? c("badRange") : c("refused")}</StatusText>
          </p>
        </MarginRow>
      ) : (
        <>
          <MarginRow columnClassName="pb-2">
            <p data-total={data.total} className="text-lead">{ofill(c("listCount"), { n: fmtCount(data.total) })}</p>
            <p className="text-note text-mut">{c("listNote")}</p>
          </MarginRow>
          {data.rows.length === 0 ? (
            <MarginRow columnClassName="border-t border-line py-4">
              <p className="text-lead text-mut">{c("noRows")}</p>
            </MarginRow>
          ) : (
            <ul>
              {data.rows.map((r) => (
                <li key={r.lead_id} data-ref={r.enquiry_ref}>
                  <MarginRow
                    margin={
                      <MarginNote strong={perStage && r.days_in_stage !== null ? ofill(c("daysShort"), { n: r.days_in_stage }) : fmtDM(r.created_at, lang)}>
                        {perStage ? <span className="block">{c("inStageShort")}</span> : null}
                      </MarginNote>
                    }
                    columnClassName="border-t border-line py-3"
                  >
                    <a href={`/staff/leads/${r.lead_id}`} className="inline-flex min-h-11 items-center font-serif text-name font-semibold hover:text-pri hover:underline">
                      {[r.first_name, r.last_name].filter(Boolean).join(" ")}
                    </a>
                    <p className="text-note text-mut">
                      {r.enquiry_ref}, {(lang === "hi" ? r.stage_name_hi : r.stage_name_en) ?? r.stage}, {r.owner_name ?? c("noOwner")}
                    </p>
                  </MarginRow>
                </li>
              ))}
            </ul>
          )}
          {data.total > PAGE ? (
            <MarginRow columnClassName="border-t border-line py-2">
              <nav className="flex flex-wrap gap-x-5">
                {offset > 0 ? (
                  <a href={link(Math.max(0, offset - PAGE))} className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">
                    {c("previous")}
                  </a>
                ) : null}
                {offset + PAGE < data.total ? (
                  <a href={link(offset + PAGE)} className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">
                    {c("next")}
                  </a>
                ) : null}
              </nav>
            </MarginRow>
          ) : null}
        </>
      )}
    </StaffFrame>
  );
}
