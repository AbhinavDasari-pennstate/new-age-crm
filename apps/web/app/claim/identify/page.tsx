import { redirect } from "next/navigation";
import { Button } from "../../../components/ui/button";
import { MarginRow } from "../../../components/ui/margin";
import { admissionsContact, baseConfig } from "../../../lib/config";
import { parseLang, type Lang } from "../../../lib/messages";
import { parseMyProfiles } from "../../../lib/my-profiles";
import { AdmissionsLinks, H1, Say } from "../../../lib/page-bits";
import { asksOffice, CLAIM_ERRORS, lookup } from "../../../lib/parent-copy";
import { link, PublicFrame } from "../../../lib/public-frame";
import { digiLocker } from "../../../lib/services";
import { api, requireSession } from "../../../lib/session-server";

export const dynamic = "force-dynamic";

type Copy = { title: string; lede: string; dl: string; dlLede: string; staff: string; staffLede: string; or: string };
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Confirm who you are",
    lede: "Your code is right and your request is open. Nothing has changed yet. To take over the profile, the college must be sure you are the person it was started for.",
    dl: "Confirm with DigiLocker",
    dlLede: "DigiLocker shares your name and date of birth from your government documents. If they match this profile, it becomes yours at once.",
    staff: "Ask a counsellor instead",
    staffLede: "You show an identity document to a counsellor, in person or on a video call. The counsellor writes down which kind of document it was, never its number, and a team lead approves.",
    or: "or",
  },
  hi: {
    title: "अपनी पहचान की पुष्टि करें",
    lede: "आपका कोड सही है और आपका अनुरोध खुल गया है। अभी कुछ नहीं बदला। प्रोफ़ाइल अपने नाम करने के लिए कॉलेज को पक्का होना चाहिए कि आप वही व्यक्ति हैं जिसके लिए इसे शुरू किया गया था।",
    dl: "DigiLocker से पुष्टि करें",
    dlLede: "DigiLocker आपके सरकारी दस्तावेज़ों से आपका नाम और जन्मतिथि साझा करता है। यदि वे इस प्रोफ़ाइल से मेल खाते हैं, तो प्रोफ़ाइल तुरंत आपकी हो जाती है।",
    staff: "काउंसलर से जँचवाएँ",
    staffLede: "आप किसी काउंसलर को पहचान का कोई दस्तावेज़ दिखाते हैं, आमने-सामने या वीडियो कॉल पर। काउंसलर बस यह लिखता है कि दस्तावेज़ किस तरह का था, उसका नंबर कभी नहीं, और एक टीम लीड मंज़ूर करता है।",
    or: "या",
  },
};

export default async function ClaimIdentify({ searchParams }: { searchParams: Promise<{ error?: string; lang?: string }> }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const session = await requireSession("applicant");
  const me = await api(session, "my_profiles").then(parseMyProfiles, () => null);
  // No open request for this account, or the profile is already theirs: nothing to choose here.
  if (!me?.claim || me.profiles.length > 0 || me.claim.recoveryRequested) redirect(link(lang, "/account"));
  const c = COPY[lang];
  const error = lookup(CLAIM_ERRORS, q.error, lang);
  const dl = digiLocker(baseConfig()).configured;
  return (
    <PublicFrame lang={lang} path="/claim/identify">
      <MarginRow>
        <H1>{c.title}</H1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.lede}</p>
        {error ? <Say tone="hot" alert>{error}</Say> : null}
        {asksOffice(q.error) ? <AdmissionsLinks contact={admissionsContact()} /> : null}
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        {dl ? (
          <form method="post" action="/api/v1/digilocker/start" className="mb-4">
            <input type="hidden" name="lang" value={lang} />
            <input type="hidden" name="for" value="claim" />
            <p className="mb-3 text-lead text-mut">{c.dlLede}</p>
            <Button variant="primary" wide type="submit">
              {c.dl}
            </Button>
          </form>
        ) : null}
        <form method="post" action="/api/v1/claim/staff">
          <input type="hidden" name="lang" value={lang} />
          <p className="mb-3 text-lead text-mut">{c.staffLede}</p>
          <Button variant={dl ? "secondary" : "primary"} wide type="submit">
            {c.staff}
          </Button>
        </form>
      </MarginRow>
    </PublicFrame>
  );
}
