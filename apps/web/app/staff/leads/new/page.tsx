import { cookies } from "next/headers";
import { AgeGate, type AgeGateCopy } from "../../../../components/public/age-gate";
import { Button } from "../../../../components/ui/button";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextBox } from "../../../../components/leads/field";
import { MarginRow, PageHeader } from "../../../../components/ui/margin";
import { baseConfig } from "../../../../lib/config";
import { keptDraft, LEAD_DRAFT_COOKIE } from "../../../../lib/lead-draft";
import { listProgrammes } from "../../../../lib/leads-api";
import { copy, errorNotice, sourceOptions } from "../../../../lib/leads-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

// Add a lead, date of birth first (blueprint 7.0). The date is read in the browser (the public enquiry's Day, Month and Year boxes) and
// goes to the server only with the finished form of an adult. Under 18, or no date, nothing is stored: the page builds the link the
// parent opens and offers it by WhatsApp, SMS or copy. After a failed save the date comes back in a short sealed cookie.
export default async function NewLead({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = copy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  // After a refused save the draft comes back from its sealed cookie. A minor, or no date, leaves nothing to come back to.
  const draft = q.error && q.error !== "minor" && q.error !== "dob_required" ? keptDraft((await cookies()).get(LEAD_DRAFT_COOKIE)?.value, baseConfig().sessionSecret) : null;
  const programmes = await listProgrammes(session);
  const gate: AgeGateCopy = {
    title: c("dob"), lede: c("dobLead"), day: c("dobDay"), month: c("dobMonth"), year: c("dobYear"), next: c("continue"), invalid: c("dobInvalid"),
    minorTitle: c("minorTitle"), minorBody: c("minorBody"), shareLabel: c("minorSend"), shareText: c("minorShare"), whatsapp: c("actWhatsapp"), sms: c("minorSms"),
    copy: c("minorCopy"), copied: c("minorCopied"), linkLabel: c("minorLink"), change: c("dobChange"), noscript: c("dobNoscript"),
  };

  return (
    <StaffFrame session={session} roles={roles} current="/staff/leads" title={c("newTitle")}>
      <PageHeader title={c("newTitle")} hideTitleOnPhone />
      <Notice error={errorNotice(q.error, lang)} />
      <MarginRow columnClassName="pt-4 max-w-2xl [&_fieldset]:max-w-sm">
        <AgeGate lang={lang} copy={gate} programme={null} initialDob={draft?.dob ?? null} scriptSrc={null} headingLevel={2}>
          <form id="enquiry-form" method="post" action="/staff/leads/action" className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="intent" value="create" />
            <TextBox label={c("firstName")} name="first_name" required maxLength={80} autoComplete="off" defaultValue={draft?.first_name} />
            <TextBox label={c("lastName")} name="last_name" maxLength={80} autoComplete="off" defaultValue={draft?.last_name} />
            <TextBox label={c("phone")} hint={c("phoneHint")} name="phone" type="tel" inputMode="numeric" autoComplete="off" defaultValue={draft?.phone} />
            <TextBox label={c("email")} name="email" type="email" autoComplete="off" defaultValue={draft?.email} />
            <TextBox label={c("stateField")} name="state" maxLength={60} defaultValue={draft?.state} />
            <TextBox label={c("cityField")} name="city" maxLength={60} defaultValue={draft?.city} />
            <Pick label={c("programmeField")} name="programme" defaultValue={draft?.programme ?? ""}>
              <option value="">{c("none")}</option>
              {programmes.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Pick>
            <Pick label={c("sourceField")} name="source" defaultValue={draft?.source || "walk-in"}>
              {sourceOptions(lang).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Pick>
            <label className="flex min-h-11 items-center gap-2 text-body sm:col-span-2">
              <input type="checkbox" name="assign" value="1" defaultChecked={draft ? draft.assign : true} className="size-5" />
              {c("assignByRules")}
            </label>
            <div className="sm:col-span-2">
              <Button type="submit" variant="primary">{c("saveLead")}</Button>
            </div>
          </form>
        </AgeGate>
      </MarginRow>
    </StaffFrame>
  );
}
