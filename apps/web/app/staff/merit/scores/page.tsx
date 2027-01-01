import type { ScoreReason } from "@newage/core/merit";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextBox } from "../../../../components/leads/field";
import { Button } from "../../../../components/ui/button";
import { Icon } from "../../../../components/ui/icon";
import { Input } from "../../../../components/ui/input";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { fmtCount } from "../../../../lib/count";
import { fmtDM } from "../../../../lib/dates";
import type { Lang } from "../../../../lib/messages";
import type { ScoreImport, ScoreImports } from "../../../../lib/merit";
import { merit, mfill, type MeritKey } from "../../../../lib/merit-copy";
import { LINK, meritFrame, meritRefused } from "../../../../lib/merit-page";
import type { Refused } from "../../../../lib/seat-matrix";
import { api, requireStaff } from "../../../../lib/session-server";
import { staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
type Q = Record<string, string | string[] | undefined>;
const PAGE = "/staff/merit/scores";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS: ScoreReason[] = ["not_found", "no_score", "twice", "ambiguous"];
// A refusal is said beside the field it is about.
const FIELD: Record<string, "programmes" | "label" | "file" | "sum" | "number" | "score"> = {
  no_programme: "programmes", no_access: "programmes", no_label: "label", no_file: "file", empty: "file", unreadable: "file", too_large: "file",
  too_many_rows: "file", not_csv: "file", checksum_missing: "sum", checksum_bad: "sum", checksum: "sum", number_column: "number", score_column: "score",
};
// Refusals about no field in particular.
const SAID = ["nothing_matched", "bad_input"];
const ROWS_SHOWN = 50;

export default async function Scores({ searchParams }: { searchParams: Promise<Q> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = merit(lang);
  const q = await searchParams;
  const one = (k: string): string => (typeof q[k] === "string" ? (q[k] as string) : "");
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const title = t("entranceScores");
  if (!roles.includes("MOF")) return meritRefused(session, roles, lang, title, t("onlyOfficer"));
  const data = await api<ScoreImports | Refused>(session, "score_imports", { p_intake_id: UUID.test(one("intake")) ? one("intake") : null });
  if (!data.granted) return meritRefused(session, roles, lang, title, t("onlyOfficer"), data.code);
  const intake = data.intake_id;
  if (!intake) return meritRefused(session, roles, lang, title, t("noIntake"));

  const error = one("error");
  const field = error ? FIELD[error] : undefined;
  const said = error === "mfa_required" ? t("mlUnfinished") : error ? t(field || SAID.includes(error) ? (`x_${error}` as MeritKey) : "failed") : "";
  const at = (f: NonNullable<typeof field>) => (field === f ? said : undefined);
  const chosen = one("programmes").split(",");
  const made = data.imports.find((i) => i.id === one("import"));

  return meritFrame(
    session,
    roles,
    title,
    <>
      <PageHeader title={title} hideTitleOnPhone />
      <MarginRow>
        <a href={`/staff/merit?intake=${intake}`} className={LINK}>{t("mlAll")}</a>
      </MarginRow>
      <Notice error={error ? (field ? t("scoresRefused") : said) : null} />
      {made ? <Imported i={made} lang={lang} /> : null}

      <MarginRow columnClassName="pb-6">
        <form method="post" action={`${PAGE}/action`} encType="multipart/form-data" className="grid max-w-xl gap-5 pt-3">
          <Pick label={t("intake")} name="intake" defaultValue={intake}>
            {data.intakes.map((i) => (
              <option key={i.id} value={i.id}>{i.academic_year}</option>
            ))}
          </Pick>
          <fieldset aria-describedby={field === "programmes" ? "programmes-error" : undefined}>
            <legend className="mb-1 text-lead font-semibold">{t("programmesLabel")}</legend>
            {data.programmes.map((p) => (
              <label key={p.id} className="flex min-h-11 items-center gap-3 text-lead">
                <input type="checkbox" name="programme" value={p.id} defaultChecked={chosen.includes(p.id) || data.programmes.length === 1} className="size-5 accent-[var(--color-pri)]" />
                {p.name[lang]}
              </label>
            ))}
            {field === "programmes" ? <p id="programmes-error" className="mt-2 text-small font-semibold text-hot">{said}</p> : null}
          </fieldset>
          <Input label={t("scoresName")} name="label" maxLength={80} autoComplete="off" hint={t("scoresNameHint")} error={at("label")} />
          <div>
            <TextBox label={t("scoresFile")} name="file" type="file" accept=".csv,text/csv" aria-invalid={field === "file" || undefined} aria-describedby={field === "file" ? "file-error" : undefined} />
            {field === "file" ? <p id="file-error" className="mt-2 text-small font-semibold text-hot">{said}</p> : null}
          </div>
          <Input label={t("checksumLabel")} name="checksum" autoComplete="off" spellCheck={false} maxLength={100} defaultValue={one("sum")} hint={t("checksumHint")} error={at("sum")} />
          <details open={field === "number" || field === "score"} className="group">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-semibold text-pri underline underline-offset-4">
              {t("headingsTitle")}
              <Icon name="chevron" className="transition-transform group-open:rotate-90" />
            </summary>
            <div className="grid gap-4 pt-2">
              <p className="text-small text-mut">{t("headingsHint")}</p>
              <Input label={t("numberHeading")} name="number_heading" maxLength={120} autoComplete="off" error={at("number")} />
              <Input label={t("scoreHeading")} name="score_heading" maxLength={120} autoComplete="off" error={at("score")} />
            </div>
          </details>
          <div>
            <Button type="submit" variant="primary">{t("bringScores")}</Button>
          </div>
        </form>
      </MarginRow>

      <MarginHeading>{t("importsSoFar")}</MarginHeading>
      {data.imports.length === 0 ? (
        <MarginRow columnClassName="pb-6">
          <p className="text-lead text-mut">{t("noImports")}</p>
        </MarginRow>
      ) : (
        <ul className="pb-6">
          {data.imports.map((i) => (
            <li key={i.id}>
              <MarginRow margin={<MarginNote strong={fmtDM(i.at, lang)} />} marginClassName="pt-3" columnClassName="border-t border-line py-2.5">
                <p className="font-serif text-name font-semibold">{i.label}</p>
                <p className="text-small text-mut">{[i.by_name, ...i.programmes.map((p) => p.name[lang])].filter(Boolean).join(", ")}</p>
                <p className="mt-1 text-lead">{mfill(t("importMatched"), { matched: fmtCount(i.matched), rows: fmtCount(i.rows_total) })}</p>
                <p className="text-small text-mut">{mfill(t("importFrom"), { heading: `“${i.heading}”` })}</p>
                <p className="text-small break-all text-mut">{mfill(t("importSum"), { sum: i.sha256.slice(0, 12) })}</p>
              </MarginRow>
            </li>
          ))}
        </ul>
      )}
    </>,
  );
}

// What came of the file just brought in: how many, and the rows an officer can do something about.
function Imported({ i, lang }: { i: ScoreImport; lang: Lang }) {
  const t = merit(lang);
  const left = REASONS.filter((r) => i.counts[r]);
  return (
    <MarginRow columnClassName="pt-2">
      <div role="status" className="grid gap-1 text-lead">
        <p className="font-semibold text-ok">{mfill(t("imported"), { matched: fmtCount(i.matched), rows: fmtCount(i.rows_total) })}</p>
        {left.length ? <p>{t("notStored")}</p> : null}
        {left.map((reason) => {
          const rows = i.errors.filter((e) => e.reason === reason).map((e) => e.row);
          const n = i.counts[reason] ?? 0;
          const shown = rows.slice(0, ROWS_SHOWN).join(", ") + (n > Math.min(rows.length, ROWS_SHOWN) ? mfill(t("rowsMore"), { n: fmtCount(n - Math.min(rows.length, ROWS_SHOWN)) }) : "");
          return (
            <p key={reason} className="break-words">{mfill(t("rowsList"), { reason: t(`r_${reason}`), n: fmtCount(n), rows: shown })}</p>
          );
        })}
        <p>{t("importedDraft")}</p>
      </div>
    </MarginRow>
  );
}
