import { ApiError } from "@newage/core/auth";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextBox } from "../../../../components/leads/field";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { onboarding, type OnboardingItem } from "../../../../lib/breach-api";
import { ccopy, cfill, complianceDone, complianceError, ctext, missingName } from "../../../../lib/compliance-copy";
import { fmtDate } from "../../../../lib/dates";
import type { Lang } from "../../../../lib/messages";
import { api, requireSession } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; aal: string; roles?: string[] };
type Staff = { id: string; name: string; status: string; deleted_at: string | null };
type Search = { done?: string; error?: string };
const str = (v: unknown): string => (typeof v === "string" ? v : "");

// A row of the checklist: the margin says done or not (said once), the column says what it is and holds the form that records it.
function Row({ item, lang, title, hint, children }: { item: OnboardingItem; lang: Lang; title: string; hint: string; children: React.ReactNode }) {
  const t = ccopy(lang);
  return (
    <li data-testid="onboarding-item">
      <MarginRow margin={<MarginNote strong={item.done ? t("oDone") : t("oNotDone")} />} columnClassName="border-t border-line py-3">
        <p className="font-semibold">{title}</p>
        <p className="max-w-xl text-small text-mut">{hint}</p>
        {children}
      </MarginRow>
    </li>
  );
}

export default async function Onboarding({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await requireSession("staff");
  const lang = staffLang(session);
  const t = ccopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.roles ?? [];
  const status = who.aal === "aal2" ? await onboarding(session) : null;
  let staff: Staff[] = [];
  if (status) {
    try {
      staff = (await api<Staff[]>(session, "list_staff")).filter((s) => s.status === "active" && !s.deleted_at);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
    }
  }
  const item = (id: OnboardingItem["id"]): OnboardingItem => status?.items.find((i) => i.id === id) ?? { id, done: false };
  // What still blocks Finish, read from the checklist itself, so the reason is on the page whenever the button is off and never depends on a redirect.
  const missing = status ? status.items.filter((i) => !i.done).map((i) => i.id) : [];
  const a = item("agreement");
  const dlt = item("dlt");
  const waba = item("waba_inr");
  const cert = item("cert_in_contact");
  const subs = item("sub_processors");

  return (
    <StaffFrame session={session} roles={roles} current="/staff/setup/onboarding" title={t("oTitle")} wide>
      <PageHeader title={t("oTitle")} sub={t("oSub")} hideTitleOnPhone actions={<Button variant="quiet" asChild><a href="/staff/setup">{t("back")}</a></Button>} />
      <Notice done={q.done === "finished" && status?.finished_at ? null : complianceDone(q.done, lang)} error={complianceError(q.error, lang)} />
      {!status ? (
        <MarginRow columnClassName="pt-3"><p role="status" className="text-lead"><StatusText tone="warn">{ctext(lang, "errNotPermitted")}</StatusText></p></MarginRow>
      ) : (
        <>
          {status.finished_at ? <MarginRow columnClassName="pb-2"><p className="text-body"><StatusText tone="ok">{cfill(t("oFinished"), { when: fmtDate(status.finished_at, lang) })}</StatusText></p></MarginRow> : null}
          <MarginHeading count={`${status.items.filter((i) => i.done).length}/5`}>{t("oTitle")}</MarginHeading>
          <ul>
            <Row item={a} lang={lang} title={t("oAgreement")} hint={t("oAgreementHint")}>
              {a.done ? <p className="text-small text-mut">{cfill(t("oAgreementLine"), { v: str(a.version), when: a.signed_on ? fmtDate(str(a.signed_on), lang) : "", h: String(a.breach_notice_hours ?? "") })}</p> : null}
              <details open={!a.done} className="mt-1">
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-body font-semibold text-pri underline underline-offset-4">{t("oRecord")}</summary>
              <form method="post" action="/staff/setup/onboarding/action" className="mt-1 grid max-w-md gap-2">
                <input type="hidden" name="intent" value="agreement" />
                <TextBox name="version" required maxLength={40} label={t("oVersion")} />
                <TextBox name="signed_on" type="date" required label={t("oSignedOn")} />
                <TextBox name="college_signatory" required maxLength={120} label={t("oCollegeSig")} />
                <TextBox name="processor_signatory" required maxLength={120} label={t("oProcSig")} />
                <TextBox name="hours" type="number" inputMode="numeric" min={1} max={2} step={1} required label={t("oHours")} defaultValue={2} />
                <TextBox name="file_key" required maxLength={200} label={t("oFile")} />
                <div><Button variant="secondary" type="submit">{t("oRecord")}</Button></div>
              </form>
              </details>
            </Row>
            <Row item={dlt} lang={lang} title={t("oDlt")} hint={t("oDltHint")}>
              <form method="post" action="/staff/setup/onboarding/action" className="mt-2 grid max-w-md gap-2">
                <input type="hidden" name="intent" value="dlt" />
                <TextBox name="value" maxLength={200} autoComplete="off" label={t("oDlt")} defaultValue={str(dlt.reference)} />
                <div><Button variant="secondary" type="submit">{t("save")}</Button></div>
              </form>
            </Row>
            <Row item={waba} lang={lang} title={t("oWaba")} hint={t("oWabaHint")}>
              <form method="post" action="/staff/setup/onboarding/action" className="mt-2 grid max-w-md gap-2">
                <input type="hidden" name="intent" value="waba" />
                <label className="flex min-h-11 items-center gap-2 text-body">
                  <input type="checkbox" name="value" value="yes" defaultChecked={waba.done} className="size-5 accent-[var(--na-pri)]" />
                  {t("oYes")}
                </label>
                <div><Button variant="secondary" type="submit">{t("save")}</Button></div>
              </form>
            </Row>
            <Row item={cert} lang={lang} title={t("oCert")} hint={t("oCertHint")}>
              <form method="post" action="/staff/setup/onboarding/action" className="mt-2 grid max-w-md gap-2">
                <input type="hidden" name="intent" value="cert" />
                <Pick name="value" label={t("oCert")} defaultValue={str(cert.staff_id)}>
                  <option value="">{t("oPickStaff")}</option>
                  {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Pick>
                <div><Button variant="secondary" type="submit">{t("save")}</Button></div>
              </form>
            </Row>
            <Row item={subs} lang={lang} title={t("oSubs")} hint={t("oSubsHint")}>
              <form method="post" action="/staff/setup/onboarding/action" className="mt-2 grid max-w-md gap-2">
                <input type="hidden" name="intent" value="subs" />
                <label className="flex min-h-11 items-center gap-2 text-body">
                  <input type="checkbox" name="value" value="yes" defaultChecked={subs.done} className="size-5 accent-[var(--na-pri)]" />
                  {t("oYes")}
                </label>
                <div><Button variant="secondary" type="submit">{t("save")}</Button></div>
              </form>
            </Row>
          </ul>
          <MarginRow columnClassName="border-t border-line py-3">
            <form method="post" action="/staff/setup/onboarding/action">
              <input type="hidden" name="intent" value="finish" />
              <Button variant="primary" type="submit" disabled={!status.ready || status.finished_at !== null}>{t("oFinish")}</Button>
            </form>
            {!status.ready && status.finished_at === null ? (
              <p className="mt-2 max-w-xl text-body" data-testid="onboarding-missing"><StatusText tone="warn">{cfill(t("oMissing"), { list: missing.map((m) => missingName(m, lang)).join(", ") })}</StatusText></p>
            ) : null}
          </MarginRow>
        </>
      )}
    </StaffFrame>
  );
}
