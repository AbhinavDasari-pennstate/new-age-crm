import { Notice } from "../../../../components/leads/notice";
import { Pick, TextArea, TextBox } from "../../../../components/leads/field";
import { Button } from "../../../../components/ui/button";
import { Icon } from "../../../../components/ui/icon";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { listAssignmentRules, listProgrammes, listStages, listTeams, type AssignmentRule, type Option, type Stage } from "../../../../lib/leads-api";
import { copy, doneNotice, errorNotice } from "../../../../lib/leads-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { reasonsText } from "../../../../lib/setup-forms";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

export default async function StagesAndRules({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = copy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const [stages, rules, teams, programmes] = await Promise.all([listStages(session), listAssignmentRules(session), listTeams(session), listProgrammes(session)]);

  const StageForm = ({ s }: { s?: Stage }) => (
    <form method="post" action="/staff/setup/stages/action" className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="intent" value="stage" />
      {s ? <input type="hidden" name="id" value={s.id} /> : null}
      <TextBox label={c("stCode")} hint={s ? undefined : c("stCodeHint")} name="code" defaultValue={s?.code ?? ""} required readOnly={Boolean(s)} pattern="[a-z][a-z0-9_]{0,30}" />
      <TextBox label={c("stPosition")} name="position" type="number" defaultValue={s?.position ?? (stages.at(-1)?.position ?? 0) + 10} required />
      <TextBox label={c("stNameEn")} name="name_en" defaultValue={s?.name_en ?? ""} required maxLength={60} />
      <TextBox label={c("stNameHi")} name="name_hi" defaultValue={s?.name_hi ?? ""} required maxLength={60} lang="hi" />
      <Pick label={c("stKind")} hint={c("stKindHint")} name="kind" defaultValue={s?.kind ?? "open"}>
        <option value="open">{c("kOpen")}</option>
        <option value="qualified">{c("kQualified")}</option>
        <option value="closed">{c("kClosed")}</option>
      </Pick>
      <label className="flex min-h-11 items-end gap-2 pb-2 text-body">
        <input type="checkbox" name="active" value="1" defaultChecked={s?.active ?? true} className="size-5" />
        {c("stActive")}
      </label>
      <TextBox label={c("stTarget")} hint={c("stTargetHint")} name="target_days" type="number" min={1} max={365} defaultValue={s?.target_days ?? ""} className="sm:col-span-2" />
      <TextArea label={c("stReasons")} hint={c("stReasonsHint")} name="reasons" defaultValue={s ? reasonsText(s.sub_reasons) : ""} className="sm:col-span-2" lang="hi" />
      <div className="sm:col-span-2">
        <Button type="submit">{s ? c("stSave") : c("stAdd")}</Button>
      </div>
    </form>
  );

  const RuleForm = ({ r, teams: ts, programmes: ps }: { r?: AssignmentRule; teams: Option[]; programmes: Option[] }) => (
    <form method="post" action="/staff/setup/stages/action" className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="intent" value="rule" />
      {r ? <input type="hidden" name="id" value={r.id} /> : null}
      <TextBox label={c("ruName")} name="name" defaultValue={r?.name ?? ""} required maxLength={80} />
      <Pick label={c("ruTeam")} name="team" defaultValue={r?.team_id ?? ts[0]?.id ?? ""}>
        {ts.map((t) => (
          <option key={t.id} value={t.id}>{t.name}</option>
        ))}
      </Pick>
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-small font-semibold">{c("ruProgrammes")}</legend>
        <div className="flex flex-wrap gap-x-5">
          {ps.map((p) => (
            <label key={p.id} className="flex min-h-11 items-center gap-2 text-body">
              <input type="checkbox" name="programmes" value={p.id} defaultChecked={r?.programme_ids.includes(p.id) ?? false} className="size-5" />
              {p.name}
            </label>
          ))}
        </div>
      </fieldset>
      <TextBox label={c("ruPriority")} name="priority" type="number" min={1} max={10000} defaultValue={r?.priority ?? (rules.at(-1)?.priority ?? 0) + 10} required />
      <label className="flex min-h-11 items-end gap-2 pb-2 text-body">
        <input type="checkbox" name="active" value="1" defaultChecked={r?.active ?? true} className="size-5" />
        {c("ruActive")}
      </label>
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <Button type="submit">{r ? c("ruSave") : c("ruAdd")}</Button>
      </div>
    </form>
  );

  const hasCatchAll = rules.some((r) => r.active && r.programme_ids.length === 0);

  return (
    <StaffFrame session={session} roles={roles} current="/staff/setup/stages" title={c("setupTitle")}>
      <PageHeader title={c("setupTitle")} hideTitleOnPhone />
      <Notice done={doneNotice(q.done, lang)} error={errorNotice(q.error, lang)} />

      <MarginHeading count={stages.length}>{c("setupStages")}</MarginHeading>
      <MarginRow columnClassName="pb-3">
        <p className="text-mut">{c("setupStagesSub")}</p>
      </MarginRow>
      {stages.length === 0 ? (
        <MarginRow columnClassName="pb-4">
          <p className="mb-3 text-lead text-mut">{c("setupNoStages")}</p>
          <form method="post" action="/staff/setup/stages/action">
            <input type="hidden" name="intent" value="seed" />
            <Button type="submit" variant="primary">{c("setupSeed")}</Button>
          </form>
        </MarginRow>
      ) : (
        stages.map((s) => (
          <MarginRow key={s.id} columnClassName="border-t border-line py-3">
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3">
                <span className="font-serif text-name font-semibold">{lang === "hi" ? s.name_hi : s.name_en}</span>
                {!s.active ? <StatusText tone="muted">{c("stOff")}</StatusText> : null}
                <Icon name="chevron" className="ml-auto text-mut transition-transform group-open:rotate-90" />
              </summary>
              <div className="pt-3">
                <StageForm s={s} />
              </div>
            </details>
          </MarginRow>
        ))
      )}
      <MarginRow columnClassName="border-t border-line py-3">
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-pri">{c("stAdd")}</summary>
          <div className="pt-3">
            <StageForm />
          </div>
        </details>
      </MarginRow>

      <MarginHeading count={rules.length}>{c("setupRules")}</MarginHeading>
      <MarginRow columnClassName="pb-3">
        <p className="text-mut">{c("setupRulesSub")}</p>
        {rules.length === 0 ? <p className="mt-2 text-mut">{c("ruNone")}</p> : null}
        {rules.length > 0 && !hasCatchAll ? (
          <p className="mt-2">
            <StatusText tone="warn">{c("ruWarn")}</StatusText>
          </p>
        ) : null}
      </MarginRow>
      {rules.map((r) => (
        <MarginRow key={r.id} columnClassName="border-t border-line py-3">
          <details>
            <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3">
              <span className="font-serif text-name font-semibold">{r.name}</span>
              <span className="text-note text-mut">
                {r.priority}, {r.team_name}, {r.members} {c("ruMembers")}, {r.assigned} {c("ruHanded")}
              </span>
              {!r.active ? <StatusText tone="muted">{c("stOff")}</StatusText> : null}
              {r.members === 0 ? <StatusText tone="warn">{c("ruNoOne")}</StatusText> : null}
            </summary>
            <div className="grid gap-3 pt-3">
              <RuleForm r={r} teams={teams} programmes={programmes} />
              <form method="post" action="/staff/setup/stages/action">
                <input type="hidden" name="intent" value="delete_rule" />
                <input type="hidden" name="id" value={r.id} />
                <Button type="submit" variant="quiet">{c("ruDelete")}</Button>
              </form>
            </div>
          </details>
        </MarginRow>
      ))}
      <MarginRow columnClassName="border-t border-line py-3">
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-pri">{c("ruAdd")}</summary>
          <div className="pt-3">
            <RuleForm teams={teams} programmes={programmes} />
          </div>
        </details>
      </MarginRow>
    </StaffFrame>
  );
}
