import { ApiError } from "@newage/core/auth";
import { formatDate, formatDateShort } from "@newage/core/enquiry-client";
import { Button } from "../../../components/ui/button";
import { MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { fmtCount } from "../../../lib/count";
import { DOCUMENT_TYPES, METHODS } from "../../../lib/identity-checks";
import { type Lang } from "../../../lib/messages";
import { SelectField } from "../../../lib/select-field";
import { api, requireSession } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Check = {
  case_id: string; enquiry_ref: string; first_name: string; last_name: string | null; dob: string | null; claimant_contact: string | null; requested_at: string | null;
  recorded: { method: string; document_type: string; at: string; by_me: boolean } | null; can_record: boolean; can_approve: boolean;
};
type Who = { kind: string; aal: string; roles?: string[] };

const NAMES: Record<Lang, { method: Record<string, string>; doc: Record<string, string> }> = {
  en: {
    method: { in_person: "In person", video_call: "Video call" },
    doc: { aadhaar_card: "Aadhaar card", passport: "Passport", driving_licence: "Driving licence", voter_id: "Voter ID", pan_card: "PAN card", school_id: "School ID", other_government_id: "Other government ID" },
  },
  hi: {
    method: { in_person: "आमने-सामने", video_call: "वीडियो कॉल" },
    doc: { aadhaar_card: "आधार कार्ड", passport: "पासपोर्ट", driving_licence: "ड्राइविंग लाइसेंस", voter_id: "मतदाता पहचान पत्र", pan_card: "पैन कार्ड", school_id: "स्कूल का पहचान पत्र", other_government_id: "अन्य सरकारी पहचान पत्र" },
  },
};

const COPY = {
  en: {
    title: "Identity checks",
    sub: (n: number) => (n === 0 ? "No one is waiting." : `${fmtCount(n)} waiting.`),
    ledeRecord: "A student who has turned 18 asked for help to take over their profile. They come to the office or call for a video call. Match them to the profile below by the reference number and the date of birth, look at an identity document with them, and record which kind it was. Never write down or photograph its number.",
    unfinished: "Your authenticator step is not finished. Identity checks need it.",
    finish: "Finish the authenticator step",
    notYours: "Your roles do not include this page.",
    claimant: "Asked from",
    requested: "Asked on",
    dob: "Date of birth on the profile",
    method: "How you checked",
    doc: "Which document",
    choose: "Choose",
    record: "Record that I checked",
    recorded: (m: string, d: string, when: string) => `Checked ${m.toLowerCase()}. Document: ${d}. Recorded on ${when}.`,
    waiting: "Waiting for a team lead to approve. It cannot be the person who recorded it.",
    approve: "Approve",
    reject: "Reject",
    decide: "Approving makes the profile the student's. The parent's account will show it. Rejecting sends the claim back and the student can ask again.",
    none: "Nothing to check.",
    done: { recorded: "Recorded. A team lead now needs to approve.", approved: "Approved. The profile now belongs to the student. The parent's account shows the change.", rejected: "Rejected. The student can ask again." } as Record<string, string>,
    errors: {
      same_person: "You recorded this check, so someone else must approve it.",
      denied: "Your role cannot do that for this profile.",
      forbidden: "You cannot do that. Finish your authenticator step, or ask a team lead.",
      nothing_to_approve: "There is nothing to approve: the check was not recorded, or it was decided already.",
      nothing_to_reject: "There is nothing to reject: it was decided already.",
      not_in_recovery: "This student is not waiting for a check any more.",
      already_recorded: "A check was already recorded for this student.",
      bad_input: "Choose how you checked and which document it was.",
      failed: "That did not work. Try again in a few minutes.",
    } as Record<string, string>,
  },
  hi: {
    title: "पहचान की जाँच",
    sub: (n: number) => (n === 0 ? "कोई प्रतीक्षा में नहीं।" : `${fmtCount(n)} प्रतीक्षा में।`),
    ledeRecord: "18 साल के हो चुके एक छात्र ने अपनी प्रोफ़ाइल अपने नाम करने में मदद माँगी है। वे कार्यालय आते हैं या वीडियो कॉल के लिए फ़ोन करते हैं। नीचे दी गई प्रोफ़ाइल से उनका मिलान संदर्भ संख्या और जन्मतिथि से करें, उनके साथ पहचान का कोई दस्तावेज़ देखें, और दर्ज करें कि वह किस तरह का था। उसका नंबर कभी न लिखें और न फ़ोटो लें।",
    unfinished: "आपका ऑथेंटिकेटर सेट नहीं हुआ है। पहचान की जाँच के लिए यह ज़रूरी है।",
    finish: "ऑथेंटिकेटर सेट करें",
    notYours: "आपकी भूमिकाओं में यह पेज शामिल नहीं है।",
    claimant: "इस संपर्क से अनुरोध",
    requested: "अनुरोध की तारीख़",
    dob: "प्रोफ़ाइल की जन्मतिथि",
    method: "आपने कैसे जाँचा",
    doc: "कौन सा दस्तावेज़",
    choose: "चुनें",
    record: "दर्ज करें कि मैंने जाँच लिया",
    recorded: (m: string, d: string, when: string) => `${m} जाँचा। दस्तावेज़: ${d}। दर्ज करने की तारीख़: ${when}।`,
    waiting: "टीम लीड की मंज़ूरी की प्रतीक्षा है। यह वही व्यक्ति नहीं हो सकता जिसने दर्ज किया।",
    approve: "मंज़ूर करें",
    reject: "अस्वीकार करें",
    decide: "मंज़ूर करने पर प्रोफ़ाइल छात्र की हो जाती है। माता-पिता के खाते में यह दिखेगा। अस्वीकार करने पर अनुरोध वापस जाता है और छात्र फिर से माँग सकता है।",
    none: "जाँचने के लिए कुछ नहीं।",
    done: { recorded: "दर्ज हो गया। अब एक टीम लीड को मंज़ूर करना है।", approved: "मंज़ूर हो गया। प्रोफ़ाइल अब छात्र की है। माता-पिता के खाते में यह बदलाव दिखता है।", rejected: "अस्वीकार हो गया। छात्र फिर से अनुरोध कर सकता है।" } as Record<string, string>,
    errors: {
      same_person: "इस जाँच को आपने दर्ज किया था, इसलिए इसे कोई और मंज़ूर करे।",
      denied: "आपकी भूमिका इस प्रोफ़ाइल के लिए यह नहीं कर सकती।",
      forbidden: "आप यह नहीं कर सकते। अपना ऑथेंटिकेटर सेट करें, या टीम लीड से कहें।",
      nothing_to_approve: "मंज़ूर करने को कुछ नहीं है: जाँच दर्ज नहीं हुई, या उस पर पहले ही फ़ैसला हो चुका है।",
      nothing_to_reject: "अस्वीकार करने को कुछ नहीं है: उस पर पहले ही फ़ैसला हो चुका है।",
      not_in_recovery: "यह छात्र अब जाँच की प्रतीक्षा में नहीं है।",
      already_recorded: "इस छात्र के लिए जाँच पहले ही दर्ज हो चुकी है।",
      bad_input: "चुनें कि आपने कैसे जाँचा और कौन सा दस्तावेज़ था।",
      failed: "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।",
    } as Record<string, string>,
  },
};

export default async function Claims({ searchParams }: { searchParams: Promise<{ error?: string; done?: string }> }) {
  const q = await searchParams;
  const session = await requireSession("staff");
  const lang = staffLang(session);
  const c = COPY[lang];
  const n = NAMES[lang];
  const who = await api<Who>(session, "whoami");
  const roles = who.roles ?? [];
  const full = who.aal === "aal2";
  let checks: Check[] = [];
  let denied = false;
  if (full) {
    try {
      checks = await api<Check[]>(session, "list_identity_checks");
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== "42501") throw e;
      denied = true;
    }
  }
  const done = q.done ? (c.done[q.done] ?? null) : null;
  const error = q.error ? (c.errors[q.error] ?? c.errors.failed!) : null;
  return (
    <StaffFrame session={session} roles={roles} current="/staff/claims" title={c.title} wide>
      <PageHeader title={c.title} sub={full ? c.sub(checks.length) : undefined} hideTitleOnPhone />
      <MarginRow columnClassName="pt-1">
        {error || done ? (
          <p role="status" className="mb-2 text-lead">
            <StatusText tone={error ? "hot" : "ok"}>{error ?? done}</StatusText>
          </p>
        ) : null}
        {!full ? (
          <>
            <p role="status" className="text-lead">
              <StatusText tone="warn">{c.unfinished}</StatusText>
            </p>
            <p>
              <Button variant="quiet" asChild>
                <a href="/staff/mfa">{c.finish}</a>
              </Button>
            </p>
          </>
        ) : denied ? (
          <p role="status" className="text-lead">
            <StatusText tone="warn">{c.notYours}</StatusText>
          </p>
        ) : (
          <p className="mb-2 text-body text-mut">{c.ledeRecord}</p>
        )}
      </MarginRow>
      {full && !denied ? (
        checks.length === 0 ? (
          <MarginRow columnClassName="pt-2">
            <p className="text-lead text-mut">{c.none}</p>
          </MarginRow>
        ) : (
          <ul>
            {checks.map((k) => (
              <li key={k.case_id} data-testid="identity-check">
                <MarginRow margin={k.requested_at ? <MarginNote strong={formatDate(k.requested_at.slice(0, 10), lang).replace(/ \d{4}$/, "")} short={formatDateShort(k.requested_at.slice(0, 10), lang)} /> : undefined} marginClassName="pt-[9px]" columnClassName="border-t border-rule py-2">
                  <p className="text-lead font-semibold">
                    {k.first_name} {k.last_name ?? ""} <span className="text-body font-normal text-mut tabular-nums">{k.enquiry_ref}</span>
                  </p>
                  <p className="text-small text-mut">
                    {c.dob}: {k.dob ? formatDate(k.dob.slice(0, 10), lang) : "-"}
                    {k.claimant_contact ? ` · ${c.claimant}: ${k.claimant_contact}` : ""}
                  </p>
                  {k.recorded ? (
                    <p className="mt-1 text-lead" data-testid="recorded">
                      {c.recorded(n.method[k.recorded.method] ?? k.recorded.method, n.doc[k.recorded.document_type] ?? k.recorded.document_type, formatDate(k.recorded.at.slice(0, 10), lang))}
                    </p>
                  ) : null}
                  {k.can_record ? (
                    <form method="post" action="/staff/claims/action" className="mt-2 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
                      <input type="hidden" name="action" value="record" />
                      <input type="hidden" name="case_id" value={k.case_id} />
                      <SelectField name="method" label={c.method} defaultValue="" required>
                        <option value="" disabled>
                          {c.choose}
                        </option>
                        {METHODS.map((m) => (
                          <option key={m} value={m}>
                            {n.method[m]}
                          </option>
                        ))}
                      </SelectField>
                      <SelectField name="document_type" label={c.doc} defaultValue="" required>
                        <option value="" disabled>
                          {c.choose}
                        </option>
                        {DOCUMENT_TYPES.map((d) => (
                          <option key={d} value={d}>
                            {n.doc[d]}
                          </option>
                        ))}
                      </SelectField>
                      <Button variant="primary" type="submit" aria-label={`${c.record}: ${k.first_name} ${k.enquiry_ref}`}>
                        {c.record}
                      </Button>
                    </form>
                  ) : null}
                  {k.can_approve ? (
                    <p className="mt-2 text-body text-mut">{c.decide}</p>
                  ) : null}
                  {k.can_approve ? (
                    <div className="mt-2 flex flex-wrap gap-3">
                      {(["approve", "reject"] as const).map((a) => (
                        <form key={a} method="post" action="/staff/claims/action">
                          <input type="hidden" name="action" value={a} />
                          <input type="hidden" name="case_id" value={k.case_id} />
                          <Button variant={a === "approve" ? "primary" : "secondary"} type="submit" aria-label={`${c[a]}: ${k.first_name} ${k.enquiry_ref}`}>
                            {c[a]}
                          </Button>
                        </form>
                      ))}
                    </div>
                  ) : null}
                  {k.recorded && !k.can_approve ? <p className="mt-1 text-body text-mut">{c.waiting}</p> : null}
                </MarginRow>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </StaffFrame>
  );
}
