import { DEFAULT_RULESET, NBA_RULES } from "@newage/core/nba";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextBox } from "../../../../components/leads/field";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { fmtCount } from "../../../../lib/count";
import { fmtDate, fmtTime } from "../../../../lib/dates";
import { dismissalCounts, nbaRules } from "../../../../lib/myday-api";
import { doneText, errorText, mcopy, mfill, type MyDayKey } from "../../../../lib/myday-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const PARAMS = ["call_after_hours", "quiet_days", "remind_days", "dismiss_days"] as const;
const REASONS = ["already_done", "wrong_time", "not_relevant", "asked_not_to_contact", "other"] as const;

export default async function NextBestAction({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = mcopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const [rules, counts] = await Promise.all([nbaRules(session), dismissalCounts(session, 30)]);
  const active = rules?.active ?? { ...DEFAULT_RULESET };
  const ruleName = (code: string) => c(`rule_${code}` as MyDayKey);

  return (
    <StaffFrame session={session} roles={roles} current="/staff/setup/next-best-action" title={c("nbaTitle")}>
      <PageHeader title={c("nbaTitle")} sub={c("nbaIntro")} hideTitleOnPhone />
      <Notice done={doneText(q.done, lang)} error={errorText(q.error, lang)} />

      <MarginHeading>{c("nbaInForce")}</MarginHeading>
      <MarginRow columnClassName="pb-2">
        <p className="text-mut">{rules && rules.versions.length > 0 ? mfill(c("nbaVersion"), { n: active.version }) : c("nbaDefault")}</p>
      </MarginRow>
      <form method="post" action="/staff/setup/next-best-action/action">
        {active.rules.map((r, i) => (
          <MarginRow key={r.code} margin={<MarginNote strong={mfill(c("nbaPosition"), { n: i + 1 })} />} marginClassName="pt-4" columnClassName="border-t border-line py-3">
            <div className="grid gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1fr)_7rem_auto] md:items-end">
              <div>
                <p className="font-semibold">{ruleName(r.code)}</p>
                <p className="text-note text-mut">{c(`ruleHelp_${r.code}` as MyDayKey)}</p>
              </div>
              <Pick label={c("nbaOrder")} name={`place_${r.code}`} defaultValue={String(i + 1)}>
                {NBA_RULES.map((_, n) => (
                  <option key={n} value={n + 1}>{n + 1}</option>
                ))}
              </Pick>
              <label className="flex min-h-11 items-center gap-2 text-body">
                <input type="checkbox" name={`on_${r.code}`} value="1" defaultChecked={r.enabled} className="size-5" />
                {c("nbaEnabled")}
              </label>
            </div>
          </MarginRow>
        ))}
        <MarginRow columnClassName="border-t border-line pt-3 pb-1">
          <p className="mb-2 font-semibold">{c("nbaSettings")}</p>
          <div className="grid items-end gap-3 sm:grid-cols-2">
            {PARAMS.map((k) => (
              <TextBox key={k} label={c(`param_${k}` as MyDayKey)} name={k} type="number" inputMode="numeric" min={1} max={k === "call_after_hours" ? 72 : 30} step={1} defaultValue={active.params[k]} required />
            ))}
          </div>
          <TextBox label={c("nbaNote")} name="note" maxLength={200} className="mt-3 max-w-xl" />
          <div className="mt-3">
            <Button type="submit" variant="primary">{c("nbaPublish")}</Button>
          </div>
        </MarginRow>
      </form>

      <MarginHeading>{c("nbaCounts")}</MarginHeading>
      <MarginRow columnClassName="pb-2">
        {!counts || counts.length === 0 ? (
          <p className="text-mut">{c("nbaCountsNone")}</p>
        ) : (
          <ul>
            {counts.map((x) => (
              <li key={`${x.rule}|${x.reason}|${x.version}`} className="border-t border-line py-2">
                <b className="font-semibold">{ruleName(x.rule)}</b>
                <span className="ml-2 text-mut">
                  {mfill(c("nbaCountLine"), { n: fmtCount(x.n), reason: REASONS.includes(x.reason as (typeof REASONS)[number]) ? c(`dr_${x.reason}` as MyDayKey) : x.reason })}, {x.version === 0 ? c("nbaBuiltIn") : mfill(c("nbaVersion"), { n: x.version })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </MarginRow>

      {rules && rules.versions.length > 0 ? (
        <>
          <MarginHeading count={rules.versions.length}>{c("nbaHistory")}</MarginHeading>
          {rules.versions.map((v) => (
            <MarginRow key={v.version} margin={<MarginNote strong={fmtDate(v.published_at, lang)}>{fmtTime(v.published_at, lang)}</MarginNote>} columnClassName="border-t border-line py-3">
              <p className="font-semibold">
                {mfill(c("nbaVersion"), { n: v.version })}
                {v.published_by ? <span className="ml-2 font-normal text-mut">{mfill(c("impBy"), { name: v.published_by })}</span> : null}
              </p>
              <p className="text-mut">{v.rules.map((r) => `${ruleName(r.code)}${r.enabled ? "" : ` (${c("nbaOff")})`}`).join(" > ")}</p>
              {v.note ? <p>{v.note}</p> : null}
            </MarginRow>
          ))}
        </>
      ) : null}
    </StaffFrame>
  );
}
