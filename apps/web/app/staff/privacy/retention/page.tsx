import { Notice } from "../../../../components/leads/notice";
import { TextBox } from "../../../../components/leads/field";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { retention } from "../../../../lib/privacy-api";
import { pcopy, pfill, privacyDone, privacyError, ruleName } from "../../../../lib/privacy-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

// How long the college keeps a record. Every period starts blank, and a blank one deletes nothing: the real periods are the college's
// lawyer's to decide. A period under the one-year floor is refused here and again by the table.
export default async function Retention({ searchParams }: { searchParams: Promise<{ done?: string; error?: string; tried?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = pcopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const r = await retention(session);

  return (
    <StaffFrame session={session} roles={roles} current="/staff/privacy/retention" title={t("retTitle")}>
      <PageHeader title={t("retTitle")} sub={t("retSub")} hideTitleOnPhone actions={<Button variant="quiet" asChild><a href="/staff/privacy">{t("backToRequests")}</a></Button>} />
      <Notice done={privacyDone(q.done, lang)} error={privacyError(q.error, lang, { days: q.tried && /^\d{1,5}$/.test(q.tried) ? Number(q.tried) : undefined })} />
      {r ? (
        <>
          <MarginRow columnClassName="pb-2">
            {q.error === "below_floor" ? null : <p className="text-body text-mut">{pfill(t("retFloor"), { days: r.floor_days })}</p>}
            <p className="text-body text-mut">{t("retNotice")}</p>
          </MarginRow>
          <MarginHeading count={r.policies.length}>{t("retTitle")}</MarginHeading>
          <ul>
            {r.policies.map((p) => (
              <li key={p.rule_key}>
                <MarginRow margin={<span className="block pt-1 font-semibold text-mar-ink tabular-nums">{p.period_days ?? "-"}</span>} columnClassName="border-t border-line py-3">
                  <form method="post" action="/staff/privacy/action" className="grid max-w-md gap-2">
                    <input type="hidden" name="intent" value="retention" />
                    <input type="hidden" name="rule" value={p.rule_key} />
                    <TextBox name="days" label={ruleName(p.rule_key, lang)} hint={t("retBlankHint")} type="number" inputMode="numeric" min={r.floor_days} max={36500} step={1} defaultValue={p.period_days ?? ""} placeholder={t("retDays")} />
                    <div>
                      <Button variant="secondary" type="submit" aria-label={`${t("retSave")}: ${ruleName(p.rule_key, lang)}`}>{t("retSave")}</Button>
                    </div>
                  </form>
                </MarginRow>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <MarginRow columnClassName="pt-3">
          <p role="status" className="text-lead"><StatusText tone="warn">{privacyError("not_permitted", lang)}</StatusText></p>
        </MarginRow>
      )}
    </StaffFrame>
  );
}
