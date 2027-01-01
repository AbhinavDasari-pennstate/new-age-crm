import { cookies } from "next/headers";
import { Notice } from "../../../../components/leads/notice";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { baseConfig } from "../../../../lib/config";
import { fmtCount } from "../../../../lib/count";
import { parseRupees, type FeeSettings } from "../../../../lib/payments";
import { pay } from "../../../../lib/payments-copy";
import { FEE_FORM, typed } from "../../../../lib/payments-server";
import { staffError } from "../../../../lib/payments-staff";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const LINK = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";
const rupees = (paise: number): string => (paise ? String(paise / 100) : "");

// The fees of each intake (Setup). The database decides who may (setup.manage with a second factor) and moves the applications that were waiting
// for a fee that is taken away.
export default async function Fees({ searchParams }: { searchParams: Promise<{ done?: string; error?: string; intake?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const d = await api<FeeSettings>(session, "fee_settings");
  const title = pay(lang, "s_feesTitle");
  const frame = (children: React.ReactNode) => (
    <StaffFrame session={session} roles={roles} current="/staff/setup/fees" title={title}>
      <PageHeader title={title} sub={<span className="font-sans">{pay(lang, "s_feesLede")}</span>} hideTitleOnPhone />
      {children}
    </StaffFrame>
  );

  if (!d.granted) {
    return frame(
      <MarginRow columnClassName="pt-2">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{pay(lang, d.code === "mfa_required" ? "s_mfa" : "s_noAccess")}</StatusText>
        </p>
        {d.code === "mfa_required" ? <a href="/staff/mfa" className={LINK}>{pay(lang, "s_finish")}</a> : null}
      </MarginRow>,
    );
  }

  const kept = q.error ? typed<{ intake: string; application_fee: string; admission_fee: string }>((await cookies()).get(FEE_FORM.cookie)?.value, baseConfig().sessionSecret, FEE_FORM, session.sub) : {};
  const feeError = (intake: string): string | undefined => (q.intake === intake && (q.error === "fee" || q.error === "bad_input") ? pay(lang, "s_feeBad") : undefined);
  const topError = q.error && !d.intakes.some((i) => feeError(i.intake_id)) ? staffError(lang, q.error) : null;
  const done = q.done === "moved" ? pay(lang, "s_feesMoved") : q.done === "saved" ? pay(lang, "s_feesSaved") : null;

  return frame(
    <>
      <Notice done={done} error={topError} />
      <MarginRow columnClassName="pt-1">
        <p className="text-mut">{pay(lang, "s_feesChange")}</p>
      </MarginRow>
      {d.intakes.length === 0 ? (
        <MarginRow columnClassName="py-3">
          <p className="text-lead text-mut">{pay(lang, "s_noIntakes")}</p>
          <a href="/staff/setup" className={LINK}>{pay(lang, "back")}</a>
        </MarginRow>
      ) : null}
      {d.intakes.map((i) => {
        const mine = kept.intake === i.intake_id ? kept : {};
        const error = feeError(i.intake_id);
        // Only the box that cannot be read is marked; if both can, the database refused the amounts and both are.
        const badApp = Boolean(error) && (parseRupees(mine.application_fee ?? "") === null || parseRupees(mine.admission_fee ?? "") !== null);
        const badAdm = Boolean(error) && (parseRupees(mine.admission_fee ?? "") === null || parseRupees(mine.application_fee ?? "") !== null);
        return (
          <div key={i.intake_id}>
            <MarginHeading>{pay(lang, "s_intake", { year: i.academic_year })}</MarginHeading>
            <MarginRow columnClassName="pb-4">
              <form method="post" action="/staff/setup/fees/action" className="grid gap-3 sm:max-w-md">
                <input type="hidden" name="intake_id" value={i.intake_id} />
                <Input label={pay(lang, "s_appFee")} name="application_fee" inputMode="decimal" autoComplete="off" defaultValue={mine.application_fee ?? rupees(i.application_fee_paise)} hint={pay(lang, "s_feeHint")} error={badApp ? error : undefined} />
                <Input label={pay(lang, "s_admFee")} name="admission_fee" inputMode="decimal" autoComplete="off" defaultValue={mine.admission_fee ?? rupees(i.admission_fee_paise)} hint={pay(lang, "s_feeHint")} error={badAdm ? error : undefined} />
                {i.waiting > 0 ? <p className="text-warn">{i.waiting === 1 ? pay(lang, "s_waitingOne") : pay(lang, "s_waiting", { n: fmtCount(i.waiting) })}</p> : null}
                <div>
                  <Button type="submit" variant="primary" wrap>{pay(lang, "s_saveFees", { year: i.academic_year })}</Button>
                </div>
              </form>
            </MarginRow>
          </div>
        );
      })}
      <MarginHeading>{pay(lang, "s_onlineHead")}</MarginHeading>
      <MarginRow columnClassName="pb-6">
        <p className="py-1 text-lead">{pay(lang, d.online ? "s_onlineOn" : "s_onlineOff")}</p>
        <p className="py-1 text-lead">{d.gst_percent === null ? pay(lang, "s_taxOff") : pay(lang, "s_taxOn", { percent: String(d.gst_percent) })}</p>
      </MarginRow>
    </>,
  );
}
