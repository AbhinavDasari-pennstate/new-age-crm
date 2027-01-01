import { cookies } from "next/headers";
import { Notice } from "../../../../components/leads/notice";
import { Facts } from "../../../../components/payments/facts";
import { keepWhole } from "../../../../components/payments/keep-whole";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { baseConfig } from "../../../../lib/config";
import { indiaDay, OFFICE_METHODS, type PayerFound } from "../../../../lib/payments";
import { money, pay, type PayKey } from "../../../../lib/payments-copy";
import { RECORD_FORM, typed } from "../../../../lib/payments-server";
import { recordsPayments, staffError } from "../../../../lib/payments-staff";
import { pt } from "../../../../lib/portal-copy";
import { SelectField } from "../../../../lib/select-field";
import { aalOf, api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";
import { TextareaField } from "../../../../lib/textarea-field";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
type Values = { number: string; purpose: string; method: string; reference: string; bank: string; received_on: string; note: string };
const LINK = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";
// Which box each answer is about; any other answer is said at the top of the page.
const FIELD: Record<string, keyof Values> = {
  purpose: "purpose", not_due: "purpose", expired: "purpose", already_waiting: "purpose", method: "method", reference: "reference", reference_used: "reference",
  bank: "bank", received_on: "received_on", note: "note", aadhaar: "note",
};
const WORDS: Record<string, PayKey> = {
  method: "s_rec_method", bank: "s_rec_bank", received_on: "s_rec_received_on", note: "s_rec_note", not_due: "s_rec_not_due",
  expired: "s_rec_expired", already_waiting: "s_rec_already_waiting", reference_used: "s_rec_reference_used", aadhaar: "s_rec_aadhaar",
};

export default async function RecordPayment({ searchParams }: { searchParams: Promise<{ found?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const title = pay(lang, "s_newTitle");
  const back = <a href="/staff/payments" className={LINK}>{pay(lang, "s_back")}</a>;
  const frame = (children: React.ReactNode) => (
    <StaffFrame session={session} roles={roles} current="/staff/payments" title={title}>
      <PageHeader title={title} hideTitleOnPhone />
      {children}
    </StaffFrame>
  );
  const refused = (key: PayKey, finish: boolean) =>
    frame(
      <MarginRow columnClassName="pt-2">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{pay(lang, key)}</StatusText>
        </p>
        {finish ? <a href="/staff/mfa" className={LINK}>{pay(lang, "s_finish")}</a> : null}
        <p>{back}</p>
      </MarginRow>,
    );
  if (!recordsPayments(roles)) return refused("s_noAccess", false);
  if (aalOf(session) !== "aal2") return refused("s_mfa", true);

  const kept: Partial<Values> = q.found === "1" ? typed<Values>((await cookies()).get(RECORD_FORM.cookie)?.value, baseConfig().sessionSecret, RECORD_FORM, session.sub) : {};
  const found = kept.number ? await api<PayerFound>(session, "find_payer", { p_application_number: kept.number }) : null;
  const code = q.error;
  const field = code ? FIELD[code] : undefined;
  const words = (f: keyof Values): string | undefined => {
    if (!code || field !== f) return undefined;
    if (code === "reference") return pay(lang, kept.method === "dd" ? "s_rec_reference_dd" : "s_rec_reference");
    return code === "purpose" ? pay(lang, "s_choose") : pay(lang, WORDS[code]!);
  };

  const step = (
    <MarginRow columnClassName="pt-2 pb-4">
      <form method="post" action="/staff/payments/action" className="grid gap-3 sm:max-w-sm">
        <input type="hidden" name="intent" value="find" />
        <p className="text-mut">{pay(lang, "s_newLede")}</p>
        <Input label={pay(lang, "s_searchNumber")} name="number" required maxLength={80} autoComplete="off" defaultValue={kept.number ?? ""} error={found && !found.granted ? pay(lang, found.code === "not_found" ? "s_notFound" : "s_err_no_access") : undefined} />
        <div>
          <Button type="submit" variant="primary">{pay(lang, "s_find")}</Button>
        </div>
      </form>
      <p>{back}</p>
    </MarginRow>
  );
  if (!found?.granted) return frame(<>{code && !field ? <Notice error={staffError(lang, code)} /> : null}{step}</>);

  const open = found.due.filter((d) => (d.code === "due" || d.code === "answer_first") && !d.waiting);
  const today = indiaDay(new Date());
  return frame(
    <>
      {code && !field ? <Notice error={staffError(lang, code)} /> : null}
      <MarginRow columnClassName="pt-2">
        <p className="text-lead font-semibold">{keepWhole(pay(lang, "s_for", { name: found.name, number: found.application_number }), found.application_number)}</p>
        <a href="/staff/payments/new" className={LINK}>{pay(lang, "s_findAgain")}</a>
        {open.length ? (
          <Facts lines={open.map((d) => [pt(lang, d.purpose), <b key={d.purpose} className="font-semibold">{money(d.amount_paise, lang)}</b>])} />
        ) : null}
        {found.due.filter((d) => !open.includes(d)).map((d) => (
          <p key={d.purpose} className="border-b border-line py-2 text-lead">
            {d.waiting
              ? pay(lang, `s_dueWaiting_${d.waiting}`, { fee: pt(lang, d.purpose) })
              : pay(lang, "s_dueExpired", { fee: pt(lang, d.purpose), amount: money(d.amount_paise, lang) })}
          </p>
        ))}
        {found.due.length === 0 ? <p className="py-2 text-lead text-mut">{pay(lang, "s_nothingDue")}</p> : null}
      </MarginRow>

      {open.length ? (
        <>
          <MarginHeading>{pay(lang, "s_details")}</MarginHeading>
          <MarginRow columnClassName="pb-4">
            <form method="post" action="/staff/payments/action" className="grid gap-4 sm:max-w-md">
              <input type="hidden" name="intent" value="record" />
              <input type="hidden" name="number" value={kept.number} />
              <input type="hidden" name="application_id" value={found.application_id} />
              <p className="text-small text-mut">{pay(lang, "s_amountNote")}</p>
              <SelectField label={pay(lang, "s_purpose")} name="purpose" required defaultValue={kept.purpose ?? (open.length === 1 ? open[0]!.purpose : "")} error={words("purpose")}>
                <option value="">{pay(lang, "s_choose")}</option>
                {open.map((d) => (
                  <option key={d.purpose} value={d.purpose}>{pay(lang, "s_option", { fee: pt(lang, d.purpose), amount: money(d.amount_paise, lang) })}</option>
                ))}
              </SelectField>
              <SelectField label={pay(lang, "s_method")} name="method" required defaultValue={kept.method ?? ""} hint={pay(lang, "s_waiverHint")} error={words("method")}>
                <option value="">{pay(lang, "s_choose")}</option>
                {OFFICE_METHODS.map((m) => (
                  <option key={m} value={m}>{pay(lang, `method_${m}`)}</option>
                ))}
              </SelectField>
              <Input label={pay(lang, "s_reference")} name="reference" autoComplete="off" maxLength={60} defaultValue={kept.reference ?? ""} hint={pay(lang, "s_referenceHint")} error={words("reference")} />
              <Input label={pay(lang, "s_bank")} name="bank" autoComplete="off" maxLength={100} defaultValue={kept.bank ?? ""} hint={pay(lang, "s_bankHint")} error={words("bank")} />
              <Input label={pay(lang, "s_received")} name="received_on" type="date" required max={today} defaultValue={kept.received_on ?? today} error={words("received_on")} />
              <TextareaField label={pay(lang, "s_note")} name="note" maxLength={300} defaultValue={kept.note ?? ""} hint={pay(lang, "s_noteHint")} error={words("note")} />
              <p className="text-small text-mut">{pay(lang, "s_saveHint")}</p>
              <div>
                <Button type="submit" variant="primary">{pay(lang, "s_save")}</Button>
              </div>
            </form>
          </MarginRow>
        </>
      ) : null}
      <MarginRow columnClassName="pb-4">{back}</MarginRow>
    </>,
  );
}
