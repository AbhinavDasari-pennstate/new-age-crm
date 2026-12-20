import { Notice } from "../../../components/leads/notice";
import { Button } from "../../../components/ui/button";
import { MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { fmtCount } from "../../../lib/count";
import { fmtDate } from "../../../lib/dates";
import { duplicateSummary, listDuplicatePairs, listStages, type DuplicatePair } from "../../../lib/leads-api";
import { copy, doneNotice, errorNotice, fill, stageName } from "../../../lib/leads-copy";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

export default async function Duplicates({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = copy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const [pairs, summary, stages] = await Promise.all([listDuplicatePairs(session), duplicateSummary(session), listStages(session)]);
  const reason = (p: DuplicatePair): string => p.reasons.map((r) => (r === "phone" ? c("dupSamePhone") : c("dupSameEmail"))).join(", ");

  return (
    <StaffFrame session={session} roles={roles} current="/staff/duplicates" title={c("dupTitle")}>
      <PageHeader title={c("dupTitle")} sub={c("dupSub")} hideTitleOnPhone />
      <Notice done={doneNotice(q.done, lang)} error={errorNotice(q.error, lang)} />
      {summary ? (
        <MarginRow columnClassName="pb-2">
          <p className="text-body">{fill(c("dupCounts"), { open: fmtCount(summary.open_pairs), merged: fmtCount(summary.merged_this_week) })}</p>
        </MarginRow>
      ) : null}
      {pairs.length === 0 ? (
        <MarginRow columnClassName="py-6">
          <p className="text-lead text-mut">{c("dupNone")}</p>
        </MarginRow>
      ) : (
        <ul>
          {pairs.map((p) => (
            <li key={`${p.a_id}-${p.b_id}`}>
              <MarginRow margin={<MarginNote strong={reason(p)} />} columnClassName="border-t border-line py-4">
                <div className="grid gap-4 md:grid-cols-2">
                  {([
                    ["a", p.a_id, p.b_id, p.a_name, p.a_ref, p.a_stage, p.a_created_at, p.a_owner_name, p.a_has_merged, p.b_has_merged],
                    ["b", p.b_id, p.a_id, p.b_name, p.b_ref, p.b_stage, p.b_created_at, p.b_owner_name, p.b_has_merged, p.a_has_merged],
                  ] as const).map(([k, id, other, name, ref, stage, created, owner, holds, otherHolds]) => (
                    <div key={k} className="min-w-0">
                      <a href={`/staff/leads/${id}`} className="inline-flex min-h-11 items-center font-serif text-name font-semibold hover:text-pri hover:underline">{name}</a>
                      <p className="text-mut">{ref}, {stageName(stages, stage, lang)}</p>
                      <p className="text-mut">{c("dupAdded")} {fmtDate(created, lang)}, {owner ?? c("unassignedWord")}</p>
                      {/* Keeping this one merges the other away, which is refused when others were merged into the other before. */}
                      {otherHolds ? null : (
                        <form method="post" action="/staff/duplicates/action" className="mt-2">
                          <input type="hidden" name="keep" value={id} />
                          <input type="hidden" name="other" value={other} />
                          <Button type="submit" name="intent" value="merge" variant="primary">{c("dupKeep")}</Button>
                        </form>
                      )}
                      {holds ? <p className="mt-2 text-note text-mut">{c("dupHolds")}</p> : null}
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-note text-mut">{c("dupMergeNote")}</p>
                <form method="post" action="/staff/duplicates/action" className="mt-1">
                  <input type="hidden" name="keep" value={p.a_id} />
                  <input type="hidden" name="other" value={p.b_id} />
                  <Button type="submit" name="intent" value="dismiss" variant="quiet">{c("dupNot")}</Button>
                </form>
              </MarginRow>
            </li>
          ))}
        </ul>
      )}
    </StaffFrame>
  );
}
