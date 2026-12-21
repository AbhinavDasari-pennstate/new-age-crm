import { guessMapping, IMPORT_FIELDS, sourceHeaders } from "@newage/core/imports";
import { Pick, TextBox } from "../../../components/leads/field";
import { FilePick } from "../../../components/leads/file-pick";
import { Notice } from "../../../components/leads/notice";
import { Button } from "../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText, type StatusTone } from "../../../components/ui/status-text";
import { fmtCount } from "../../../lib/count";
import { ConfigError } from "../../../lib/config";
import { fmtDate, fmtTime } from "../../../lib/dates";
import { importsOn, importStore } from "../../../lib/import-store";
import { getImport, listImports, type ImportRun, type ImportStatus } from "../../../lib/myday-api";
import { doneText, errorText, mcopy, mfill, type MyDayKey } from "../../../lib/myday-copy";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCEPT = ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const TONE: Record<ImportStatus, StatusTone> = { uploaded: "warn", checked: "warn", importing: "warn", done: "ok", failed: "hot", cancelled: "muted" };
const STATUS_KEY: Record<ImportStatus, MyDayKey> = { uploaded: "stUploaded", checked: "stChecked", importing: "stImporting", done: "stDone", failed: "stFailed", cancelled: "stCancelled" };

export default async function Imports({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = mcopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const run = q.run && UUID.test(q.run) ? await getImport(session, q.run) : null;
  const runs = run ? null : await listImports(session);
  const status = (s: ImportStatus) => <StatusText tone={TONE[s]}>{c(STATUS_KEY[s])}</StatusText>;
  const on = importsOn();
  // After a refusal of the column choices the page gets them back in the address ("-" is "not in the sheet"), so nothing is undone.
  const picked = IMPORT_FIELDS.some((f) => q[`col_${f}`] !== undefined);
  const choice = (f: (typeof IMPORT_FIELDS)[number], guess: string): string => {
    const v = q[`col_${f}`];
    return picked ? (v !== undefined && /^\d{1,3}$/.test(v) ? v : "") : guess;
  };
  const refused: readonly string[] = q.error === "dob_required" ? ["dob"] : q.error === "name_required" ? ["first_name", "full_name"] : q.error === "contact_required" ? ["phone", "email"] : [];

  // The mapping step reads only the header row of the stored sheet.
  let head: Awaited<ReturnType<typeof sourceHeaders>> | null = null;
  if (run?.status === "uploaded") {
    try {
      head = await sourceHeaders(importStore(), run.id);
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      head = { error: "file_gone" };
    }
  }

  const report = (r: ImportRun) => [
    { value: r.rows, label: c("kpiRows") },
    { value: r.status === "done" ? r.created : r.to_create, label: r.status === "done" ? c("kpiCreated") : c("kpiCreate") },
    { value: r.duplicates, label: c("kpiDup") },
    { value: r.errors, label: c("kpiErrors") },
    { value: r.dropped_dob, label: c("kpiDropped") },
    { value: r.without_consent, label: c("kpiNoConsent") },
  ];

  return (
    <StaffFrame session={session} roles={roles} current="/staff/imports" title={c("impTitle")}>
      <PageHeader title={c("impTitle")} sub={c("impSub")} hideTitleOnPhone />
      <Notice done={doneText(q.done, lang)} error={errorText(q.error, lang)} />

      {run ? (
        <>
          <MarginRow columnClassName="pt-1">
            <a href="/staff/imports" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{c("impBack")}</a>
          </MarginRow>
          <MarginHeading>{run.source}</MarginHeading>
          <MarginRow margin={<MarginNote strong={fmtDate(run.created_at, lang)}>{fmtTime(run.created_at, lang)}</MarginNote>} columnClassName="pb-2">
            <p>{status(run.status)}</p>
            <p className="text-mut">
              {run.by ? `${mfill(c("impBy"), { name: run.by })} · ` : null}
              {c(`basis_${run.consent_basis}` as MyDayKey)}
            </p>
          </MarginRow>

          {run.status === "uploaded" ? (
            head && !("error" in head) ? (
              <form method="post" action="/staff/imports/action">
                <input type="hidden" name="run" value={run.id} />
                <input type="hidden" name="intent" value="check" />
                <MarginHeading>{c("impMapTitle")}</MarginHeading>
                <MarginRow columnClassName="pb-2">
                  <p className="text-mut">{c("impMapNote")}</p>
                  <p className="mt-1 text-mut">{c("impDobNote")}</p>
                </MarginRow>
                <MarginRow columnClassName="border-t border-line pt-3 pb-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {IMPORT_FIELDS.map((f) => (
                      <Pick key={f} label={c(`fld_${f}` as MyDayKey)} name={`col_${f}`} defaultValue={choice(f, String(guessMapping(head.headers)[f] ?? ""))} invalid={refused.includes(f)}>
                        <option value="">{c("impNoColumn")}</option>
                        {head.headers.map((h, i) => (
                          <option key={i} value={i}>{h || `#${i + 1}`}</option>
                        ))}
                      </Pick>
                    ))}
                  </div>
                  <p className="mt-3 text-note text-mut">{c("impCheckNote")}</p>
                  <div className="mt-3">
                    <Button type="submit" variant="primary">{c("impCheck")}</Button>
                  </div>
                </MarginRow>
              </form>
            ) : (
              <MarginRow columnClassName="py-3">
                <p role="status" className="text-lead"><StatusText tone="hot">{errorText(head?.error, lang)}</StatusText></p>
              </MarginRow>
            )
          ) : (
            <MarginRow columnClassName="pb-2">
              <dl className="max-w-[420px]">
                {report(run).map((f) => (
                  <div key={f.label} className="flex items-baseline justify-between gap-4 border-t border-rule py-2.5">
                    <dt>{f.label}</dt>
                    <dd className="font-semibold tabular-nums">{fmtCount(f.value)}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-note text-mut">{c("impBlockedNote")}</p>
            </MarginRow>
          )}

          <MarginRow columnClassName="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
            {run.status === "checked" && run.to_create > 0 ? (
              <form method="post" action="/staff/imports/action">
                <input type="hidden" name="run" value={run.id} />
                <input type="hidden" name="intent" value="import" />
                <Button type="submit" variant="primary">{mfill(c("impGo"), { n: fmtCount(run.to_create) })}</Button>
              </form>
            ) : null}
            {run.status === "checked" && run.to_create === 0 ? <p className="text-mut">{c("impNothing")}</p> : null}
            {run.status === "uploaded" || run.status === "checked" ? (
              <form method="post" action="/staff/imports/action">
                <input type="hidden" name="run" value={run.id} />
                <input type="hidden" name="intent" value="cancel" />
                <Button type="submit" variant="quiet">{c("impCancel")}</Button>
              </form>
            ) : null}
            {run.status !== "uploaded" && run.error_rows.length > 0 ? (
              <Button variant="quiet" asChild>
                <a href={`/staff/imports/errors?run=${run.id}`}>{c("impErrors")}</a>
              </Button>
            ) : null}
          </MarginRow>
          {run.status !== "uploaded" && run.error_rows.length > 0 ? (
            <MarginRow columnClassName="pt-1 pb-3">
              <p className="text-note text-mut">{c("impErrorsNote")}</p>
            </MarginRow>
          ) : null}
        </>
      ) : runs === null ? (
        <MarginRow columnClassName="py-4">
          {roles.some((r) => r === "DIR" || r === "ADM") ? (
            <>
              <p role="status" className="text-lead">{c("impNeedMfa")}</p>
              <Button variant="quiet" asChild>
                <a href="/staff/mfa">{c("mdNoMfaLink")}</a>
              </Button>
            </>
          ) : (
            <p role="status" className="text-lead">{c("impNoAccess")}</p>
          )}
        </MarginRow>
      ) : (
        <>
          <MarginHeading>{c("impNew")}</MarginHeading>
          {on ? (
            <form method="post" action="/staff/imports/upload" encType="multipart/form-data">
              <MarginRow columnClassName="border-t border-line pt-3 pb-3">
                <div className="grid max-w-xl gap-3">
                  {lang === "hi" ? (
                    <FilePick label={c("impFile")} name="file" accept={ACCEPT} choose={c("impChooseFile")} none={c("impNoFileChosen")} />
                  ) : (
                    <TextBox label={c("impFile")} name="file" type="file" required accept={ACCEPT} />
                  )}
                  <TextBox label={c("impSource")} hint={c("impSourceHint")} name="source" required maxLength={80} />
                  <div>
                    <Pick label={c("impBasis")} name="basis" defaultValue="none">
                      <option value="none">{c("basis_none")}</option>
                      <option value="column">{c("basis_column")}</option>
                      <option value="signed">{c("basis_signed")}</option>
                    </Pick>
                    <p className="mt-1 text-note text-mut">{c("impBlockedNote")}</p>
                  </div>
                </div>
                <p className="mt-3 text-mut">{c("impDobNote")}</p>
                <p className="text-mut">{c("impDeleteNote")}</p>
                <div className="mt-3">
                  <Button type="submit" variant="primary">{c("impUpload")}</Button>
                </div>
              </MarginRow>
            </form>
          ) : (
            <MarginRow columnClassName="border-t border-line py-3">
              <p role="status" className="text-lead">{c("impOff")}</p>
              <Button variant="quiet" asChild>
                <a href="/staff/leads/new">{c("impOffLink")}</a>
              </Button>
            </MarginRow>
          )}

          <MarginHeading count={runs.length}>{c("impPast")}</MarginHeading>
          {runs.length === 0 ? (
            <MarginRow columnClassName="py-3">
              <p className="text-mut">{c("impNoRuns")}</p>
            </MarginRow>
          ) : (
            <ul>
              {runs.map((r) => (
                <li key={r.id}>
                  <MarginRow margin={<MarginNote strong={fmtDate(r.created_at, lang)}>{fmtTime(r.created_at, lang)}</MarginNote>} columnClassName="border-t border-line py-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <a href={`/staff/imports?run=${r.id}`} className="inline-flex min-h-11 items-center font-semibold text-pri hover:underline">{r.source}</a>
                      <span>{status(r.status)}</span>
                    </div>
                    <p className="text-note text-mut">
                      {mfill(c("impRows"), { n: fmtCount(r.rows) })}
                      {r.status === "done" ? `, ${fmtCount(r.created)} ${c("kpiCreated").toLowerCase()}` : ""}
                      {r.dropped_dob > 0 ? `, ${fmtCount(r.dropped_dob)} ${c("kpiDropped").toLowerCase()}` : ""}
                    </p>
                  </MarginRow>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </StaffFrame>
  );
}
