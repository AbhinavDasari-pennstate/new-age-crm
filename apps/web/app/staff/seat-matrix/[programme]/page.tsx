import { CATEGORIES, TIE_BREAKS, type Conversion, type Rules } from "@newage/core/merit";
import type { ReactNode } from "react";
import { Notice } from "../../../../components/leads/notice";
import { Button } from "../../../../components/ui/button";
import { Icon } from "../../../../components/ui/icon";
import { Input } from "../../../../components/ui/input";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { fmtDate, fmtTime } from "../../../../lib/dates";
import type { Lang } from "../../../../lib/messages";
import { categoryShort, merit, mfill, quotaTab, ruleLines, tieName, type MeritKey } from "../../../../lib/merit-copy";
import {
  boxAtFault, CELL_HORIZONTALS, CONVERSION_FROM, CONVERSION_TO, openedField, parseQuota, QUOTA_CODES, seatField,
  type MeritRules, type Programme, type Refused, type RuleVersion, type SeatMatrix,
} from "../../../../lib/seat-matrix";
import { SelectField } from "../../../../lib/select-field";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
type Q = Record<string, string | string[] | undefined>;
const LIST = "/staff/seat-matrix";
const SEATS_SAID = "seats-said";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK = "inline-flex min-h-11 min-w-11 items-center justify-center";
const SUMMARY = "inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-semibold text-pri underline underline-offset-4";
const TIE_LABELS: MeritKey[] = ["tie1", "tie2", "tie3", "tie4", "tie5", "tie6"];

export default async function ProgrammeSeats({ params, searchParams }: { params: Promise<{ programme: string }>; searchParams: Promise<Q> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = merit(lang);
  const { programme } = await params;
  const q = await searchParams;
  const one = (k: string): string => (typeof q[k] === "string" ? (q[k] as string) : "");
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const asked = UUID.test(one("intake")) ? one("intake") : null;
  const data = await api<SeatMatrix | Refused>(session, "seat_matrix", { p_intake_id: asked });

  const frame = (title: string, children: ReactNode) => (
    <StaffFrame session={session} roles={roles} current={LIST} title={title}>
      {children}
    </StaffFrame>
  );
  const refusal = (text: string) =>
    frame(
      t("title"),
      <>
        <PageHeader title={t("title")} hideTitleOnPhone />
        <MarginRow columnClassName="pt-2">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{text}</StatusText>
          </p>
          <a href={LIST} className={`${LINK} font-semibold text-pri underline underline-offset-4`}>{t("back")}</a>
        </MarginRow>
      </>,
    );

  if (!data.granted) return refusal(t(data.code === "mfa_required" ? "unfinished" : "noPage"));
  const p = data.programmes.find((x) => x.id === programme);
  const intake = data.intakes.find((i) => i.id === data.intake_id);
  if (!p || !intake || !(p.can_manage || p.detail)) return refusal(t("noPage"));
  const rules = await api<MeritRules | Refused>(session, "merit_rules", { p_programme_id: p.id, p_intake_id: intake.id });
  if ("granted" in rules && !rules.granted) return refusal(t("noPage"));
  const { latest, versions } = rules as MeritRules;

  const quota = parseQuota(one("quota"));
  const error = one("error");
  const done = one("done");
  const problem = error === "bad_rules" ? one("problem") : "";
  const name = p.name[lang];
  const here = (to: string) => `${LIST}/${p.id}?intake=${intake.id}&quota=${to}`;

  const doneText = done === "seats" ? t("seatsSaved") : done === "rules" ? t("rulesSaved") : done === "same" ? t("rulesSame") : null;
  const errorText = !error
    ? null
    : error === "below_filled" ? t(p.detail ? "belowFilled" : "belowFilledSetup")
    : error === "changed" ? t("rulesChanged")
    : error === "bad_rules" ? t(problem === "bad_shape" ? "p_bad_shape" : "rulesRefused")
    : error === "bad_input" ? t("seatsBadInput")
    : error === "no_access" || error === "forbidden" ? t("refused")
    : t("failed");
  // A refused form comes back as it was typed: numbers and codes only, from the address.
  const seatsRefused = error === "bad_input" || error === "below_filled" || (error === "no_access" && one("form") === "seats");
  const rulesRefused = error === "bad_rules" || error === "changed" || (error === "no_access" && one("form") === "rules");

  // A refused save of seats is said under their heading.
  const atSeats = !!error && one("form") === "seats";
  // What the rules form left behind is said beside the rules, which the address points at.
  const atRules = done === "rules" || done === "same" || (!!error && one("form") === "rules");

  return frame(
    name,
    <>
      <PageHeader title={name} sub={mfill(t("sub"), { year: intake.academic_year, day: fmtDate(new Date(), lang) })} hideTitleOnPhone />
      <MarginRow>
        <a href={`${LIST}?intake=${intake.id}`} className={`${LINK} font-semibold text-pri underline underline-offset-4`}>{t("back")}</a>
      </MarginRow>
      {atRules || atSeats ? null : <Notice done={doneText} error={errorText} />}

      <MarginHeading>{t("seats")}</MarginHeading>
      {atSeats ? (
        <div id={SEATS_SAID}>
          <Notice error={errorText} />
        </div>
      ) : null}
      <MarginRow columnClassName="pb-1">
        <nav aria-label={t("quotas")} className="flex flex-wrap gap-x-4 text-body">
          {QUOTA_CODES.map((code) => (
            <a key={code} href={here(code)} aria-current={code === quota ? "true" : undefined} className={code === quota ? `${LINK} font-semibold text-pri underline underline-offset-4` : `${LINK} text-ink hover:underline`}>
              {quotaTab(lang, code, (p.quotas?.find((x) => x.quota === code)?.cells ?? []).reduce((n, c) => n + c.sanctioned, 0))}
            </a>
          ))}
        </nav>
      </MarginRow>
      <MarginRow columnClassName="pb-6">
        <Seats p={p} intake={intake.id} quota={quota} lang={lang} typed={seatsRefused ? one : null} below={error === "below_filled"} />
      </MarginRow>

      <div id="rules" className="scroll-mt-20">
        <MarginHeading>{t("rules")}</MarginHeading>
        {atRules ? <Notice done={doneText} error={errorText} /> : null}
      </div>
      <MarginRow columnClassName="pb-2">
        {latest ? <Version v={latest} lang={lang} /> : <p className="text-lead text-mut">{t("noRules")}</p>}
      </MarginRow>
      {p.can_manage ? (
        <MarginRow columnClassName="pb-2">
          <details open={rulesRefused || !latest} className="group">
            <summary className={SUMMARY}>
              {t(latest ? "changeRules" : "setRules")}
              <Icon name="chevron" className="transition-transform group-open:rotate-90" />
            </summary>
            <RulesForm p={p} intake={intake.id} quota={quota} lang={lang} latest={latest} typed={rulesRefused ? one : null} problem={problem} />
          </details>
        </MarginRow>
      ) : null}
      {versions.length > 1 ? (
        <MarginRow columnClassName="pb-6">
          <details className="group">
            <summary className={SUMMARY}>
              {t("earlier")}
              <Icon name="chevron" className="transition-transform group-open:rotate-90" />
            </summary>
            <ul>
              {versions.slice(1).map((v) => (
                <li key={v.version} className="border-t border-line py-3">
                  <Version v={v} lang={lang} />
                </li>
              ))}
            </ul>
          </details>
        </MarginRow>
      ) : null}
    </>,
  );
}

function Version({ v, lang }: { v: RuleVersion; lang: Lang }) {
  const t = merit(lang);
  const when = `${fmtDate(v.saved_at, lang)}, ${fmtTime(v.saved_at, lang)}`;
  return (
    <div>
      <p className="text-note text-mut">{mfill(t("ruleVersion"), { n: v.version, name: v.saved_by_name ?? "", when })}</p>
      {ruleLines(v.rules, lang).map((line) => (
        <p key={line} className="mt-1 text-lead">{line}</p>
      ))}
    </div>
  );
}

// One block per category, each with its four numbers, two by two on a phone. Empty boxes are no seats.
function Seats({ p, intake, quota, lang, typed, below }: { p: Programme; intake: string; quota: string; lang: Lang; typed: ((k: string) => string) | null; below: boolean }) {
  const t = merit(lang);
  const cells = p.quotas?.find((x) => x.quota === quota)?.cells ?? [];
  // A refusal for seats promised on a published list marks no box by what is taken: then every box that was lowered is marked.
  const short = !!typed && cells.some((x) => boxAtFault(p.detail, typed(seatField(x.category, x.horizontal)), typed(openedField(x.category, x.horizontal)), x));
  return (
    <form method="post" action={`${LIST}/${p.id}/action`} className="grid gap-4 pt-2">
      <input type="hidden" name="intent" value="seats" />
      <input type="hidden" name="intake" value={intake} />
      <input type="hidden" name="quota" value={quota} />
      {CATEGORIES.map((c) => (
        <fieldset key={c} className="border-t border-line pt-1">
          <legend className="pr-2 font-serif text-name font-semibold">{categoryShort(lang, c)}</legend>
          <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-4">
            {CELL_HORIZONTALS.map((h) => {
              const cell = cells.find((x) => x.category === c && x.horizontal === h);
              const field = seatField(c, h);
              // A refused form keeps the numbers the page was first opened with.
              const opened = openedField(c, h);
              const fault = below && !!typed && boxAtFault(p.detail && short, typed(field), typed(opened), cell);
              return (
                <div key={`${quota}-${field}`}>
                  <input type="hidden" name={opened} value={typed ? typed(opened) : (cell?.sanctioned ?? "")} />
                  <Input
                    label={t(`h_${h}`)}
                    name={field}
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={6}
                    invalid={fault}
                    aria-describedby={fault ? SEATS_SAID : undefined}
                    readOnly={!p.can_manage}
                    defaultValue={typed ? typed(field) : (cell?.sanctioned ?? "")}
                    hint={p.detail && cell ? mfill(t(cell.held ? "takenHeldLeft" : "takenLeft"), { taken: cell.filled ?? 0, held: cell.held ?? 0, left: cell.remaining ?? 0 }) : undefined}
                  />
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      {p.can_manage ? (
        <div>
          <Button type="submit" variant="primary">{t("saveSeats")}</Button>
        </div>
      ) : null}
    </form>
  );
}

function RulesForm({ p, intake, quota, lang, latest, typed, problem }: { p: Programme; intake: string; quota: string; lang: Lang; latest: RuleVersion | null; typed: ((k: string) => string) | null; problem: string }) {
  const t = merit(lang);
  const rules: Rules | null = latest?.rules ?? null;
  const value = (k: string, saved: string | number | undefined): string | number => (typed ? typed(k) : (saved ?? ""));
  const bad = (...codes: string[]) => codes.includes(problem);
  const said = (id: string, code: string) => (
    <p id={id} className="mt-2 text-small font-semibold text-hot">{t(`p_${code}` as MeritKey)}</p>
  );
  const weightsBad = bad("bad_weight", "weights_sum");
  const conversions: (Conversion | undefined)[] = rules?.conversions ?? [];
  // The rows there are, plus three empty ones, up to the twelve the rules may hold.
  let last = conversions.length;
  if (typed) for (let i = 1; i <= 12; i++) if (typed(`from_${i}`) || typed(`to_${i}`)) last = i;
  const rows = Math.min(12, last + 3);

  return (
    <form method="post" action={`${LIST}/${p.id}/action`} className="grid gap-5 pt-3">
      <input type="hidden" name="intent" value="rules" />
      <input type="hidden" name="intake" value={intake} />
      <input type="hidden" name="quota" value={quota} />
      <input type="hidden" name="version" value={latest?.version ?? 0} />
      <fieldset>
        <legend className="mb-1 font-serif text-name font-semibold">{t("weights")}</legend>
        <p className="mb-2 text-small text-mut">{t("weightsSum")}</p>
        <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
          {(["class_10", "class_12", "degree", "entrance"] as const).map((part) => (
            <Input
              key={part}
              label={t(`w_${part}`)}
              name={`weight_${part}`}
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              defaultValue={value(`weight_${part}`, rules?.weights[part])}
              invalid={weightsBad}
              aria-describedby={weightsBad ? "weights-error" : undefined}
            />
          ))}
        </div>
        {weightsBad ? said("weights-error", problem) : null}
        <Input
          className="mt-3 sm:max-w-xs"
          label={t("outOf")}
          name="entrance_out_of"
          inputMode="decimal"
          autoComplete="off"
          maxLength={16}
          defaultValue={value("entrance_out_of", rules?.entrance_out_of)}
          error={bad("entrance_out_of") ? t("p_entrance_out_of") : undefined}
        />
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-serif text-name font-semibold">{t("ties")}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {TIE_LABELS.map((label, i) => (
            <SelectField key={label} label={t(label)} name={`tie_${i + 1}`} defaultValue={value(`tie_${i + 1}`, rules?.tie_breaks[i])} invalid={bad("tie_breaks")} aria-describedby={bad("tie_breaks") ? "ties-error" : undefined}>
              <option value="">{t("nothing")}</option>
              {TIE_BREAKS.map((v) => (
                <option key={v} value={v}>{capital(tieName(lang, v))}</option>
              ))}
            </SelectField>
          ))}
        </div>
        {bad("tie_breaks") ? said("ties-error", "tie_breaks") : null}
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-serif text-name font-semibold">{t("conversions")}</legend>
        <p className="mb-2 text-small text-mut">{t("oneRow")}</p>
        <div className="grid gap-3">
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="grid gap-3 border-t border-line pt-2 sm:grid-cols-2">
              <SelectField label={t("from")} name={`from_${i + 1}`} defaultValue={value(`from_${i + 1}`, conversions[i]?.from)} invalid={bad("conversions")} aria-describedby={bad("conversions") ? "conversions-error" : undefined}>
                <option value="">{t("nothing")}</option>
                {CONVERSION_FROM.map((v) => (
                  <option key={v} value={v}>{seatsOf(lang, v)}</option>
                ))}
              </SelectField>
              <SelectField label={t("to")} name={`to_${i + 1}`} defaultValue={value(`to_${i + 1}`, conversions[i]?.to)} invalid={bad("conversions")} aria-describedby={bad("conversions") ? "conversions-error" : undefined}>
                <option value="">{t("nothing")}</option>
                {CONVERSION_TO.map((v) => (
                  <option key={v} value={v}>{v === "same" ? t("toSame") : seatsOf(lang, v)}</option>
                ))}
              </SelectField>
            </div>
          ))}
        </div>
        {bad("conversions") ? said("conversions-error", "conversions") : null}
      </fieldset>
      <div>
        <Button type="submit" variant="primary">{t("saveRules")}</Button>
      </div>
    </form>
  );
}

// A choice starts with a capital; the same words inside a sentence do not.
const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

// A category by its short name, and the three horizontals by theirs.
function seatsOf(lang: Lang, v: string): string {
  return v === "pwd" || v === "women" || v === "defence" ? merit(lang)(`h_${v}`) : categoryShort(lang, v as (typeof CATEGORIES)[number]);
}
