import { BreachNext } from "../../../components/breach-next";
import { Notice } from "../../../components/leads/notice";
import { TextArea, TextBox } from "../../../components/leads/field";
import { Button } from "../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { fmtCount } from "../../../lib/count";
import { listBreaches, type BreachRow } from "../../../lib/breach-api";
import { ccopy, cfill, className, complianceDone, complianceError, ctext, DATA_CLASSES, statusName } from "../../../lib/compliance-copy";
import { fmtDM, fmtTime, toInputValue } from "../../../lib/dates";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

function Incident({ b, lang, now }: { b: BreachRow; lang: "en" | "hi"; now: Date }) {
  const t = ccopy(lang);
  return (
    <li>
      <MarginRow margin={<MarginNote strong={fmtDM(b.noticed_at, lang)} short={fmtDM(b.noticed_at, lang)}>{fmtTime(b.noticed_at, lang)}</MarginNote>} columnClassName="border-t border-line py-3">
        <a href={`/staff/breach/${b.id}`} className="block min-h-11 hover:underline">
          <span className="font-serif text-lead font-semibold">{b.reference}</span>
          {b.is_drill ? <span className="ml-2 text-small text-mut">{t("drillWord")}</span> : null}
          <span className="ml-2 text-small text-mut">{statusName(b.status, lang)}</span>
        </a>
        <p className="text-body">{b.nature}</p>
        <p className="text-small text-mut">{cfill(t("whatCounts"), { n: fmtCount(b.affected_count), m: fmtCount(b.minors_affected) })}</p>
        {b.status === "closed" ? null : <BreachNext clocks={b.clocks} now={now} lang={lang} className="text-small" />}
      </MarginRow>
    </li>
  );
}

export default async function BreachRegister({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = ccopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const breaches = await listBreaches(session);
  const now = new Date();

  return (
    <StaffFrame session={session} roles={roles} current="/staff/breach" title={t("bTitle")}>
      <PageHeader title={t("bTitle")} sub={t("bSub")} hideTitleOnPhone />
      <Notice done={complianceDone(q.done, lang)} error={complianceError(q.error, lang)} />
      {breaches === null ? (
        <MarginRow columnClassName="pt-3">
          <p role="status" className="text-lead"><StatusText tone="warn">{ctext(lang, "errNotPermitted")}</StatusText></p>
        </MarginRow>
      ) : (
        <>
          <MarginHeading count={breaches.length}>{t("bList")}</MarginHeading>
          {breaches.length === 0 ? (
            <MarginRow columnClassName="pb-3">
              <p className="text-body text-mut">{t("bEmpty")}</p>
            </MarginRow>
          ) : (
            <ul>{breaches.map((b) => <Incident key={b.id} b={b} lang={lang} now={now} />)}</ul>
          )}

          <MarginHeading>{t("openTitle")}</MarginHeading>
          <MarginRow columnClassName="border-t border-line py-3">
            <form method="post" action="/staff/breach/action" className="grid max-w-xl gap-3">
              <input type="hidden" name="intent" value="open" />
              <TextBox name="noticed" type="datetime-local" required label={t("fNoticed")} defaultValue={toInputValue(now)} />
              <TextArea name="nature" required maxLength={2000} rows={4} label={t("fNature")} hint={t("fNatureHint")} />
              <fieldset className="grid gap-1">
                <legend className="mb-1 text-small font-semibold">{t("fClasses")}</legend>
                {DATA_CLASSES.map((c) => (
                  <label key={c} className="flex min-h-11 items-center gap-2 text-body">
                    <input type="checkbox" name="class" value={c} className="size-5 accent-[var(--na-pri)]" />
                    {className(c, lang)}
                  </label>
                ))}
              </fieldset>
              <TextBox name="affected" type="number" inputMode="numeric" min={0} max={9999999} step={1} required label={t("fAffected")} defaultValue={0} />
              <TextBox name="minors" type="number" inputMode="numeric" min={0} max={9999999} step={1} label={t("fMinors")} defaultValue={0} />
              <TextArea name="containment" maxLength={2000} rows={3} label={t("fContain")} hint={t("fNatureHint")} />
              <label className="flex min-h-11 items-start gap-2 text-body">
                <input type="checkbox" name="drill" value="1" className="mt-0.5 size-5 flex-none accent-[var(--na-pri)]" />
                <span>
                  {t("fDrill")}
                  <span className="block text-note text-mut">{t("fDrillHint")}</span>
                </span>
              </label>
              <div>
                <Button variant="primary" type="submit">{t("openBtn")}</Button>
              </div>
            </form>
          </MarginRow>
        </>
      )}
    </StaffFrame>
  );
}
