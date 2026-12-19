import { cookies } from "next/headers";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { MarginRow } from "../../components/ui/margin";
import { admissionsContact, otpConfig, type Admissions } from "../../lib/config";
import { parseLang, type Lang } from "../../lib/messages";
import { AdmissionsLinks, DobFields, H1, Say } from "../../lib/page-bits";
import { asksOffice, CLAIM_ERRORS, lookup } from "../../lib/parent-copy";
import { readTyped, TYPED_COOKIE } from "../../lib/parent-flow";
import { pageTitle } from "../../lib/public-data";
import { PublicFrame } from "../../lib/public-frame";
import { Turnstile } from "../../lib/turnstile";

export const dynamic = "force-dynamic";

// A student who has turned 18 takes over the profile a parent started (blueprint 7.0 "Turning 18"). They prove their OWN contact
// with a code, and name the profile by its reference and date of birth. That alone moves nothing.
const tight = (number: string): string => number.replace(/ /g, "\u00a0");
type Copy = { title: string; lede: string; reference: string; referenceHint: string; dob: string; contact: string; contactHint: string; send: string; help: (a: Admissions | null) => string };
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Take over your profile",
    lede: "Your parent or guardian started an enquiry for you. Now that you are 18 it is yours. Give the reference number you were told and your date of birth, and the contact you want to use. We send a code to it.",
    reference: "Reference number",
    referenceHint: "It looks like NA-27-000123. Your parent has it on their account page.",
    dob: "Your date of birth",
    contact: "Your own mobile number or email address",
    contactHint: "Not your parent's. We send a one-time code to it.",
    send: "Send me a code",
    help: (a) => `Stuck? ${a?.phone ? `Call the admissions office on ${tight(a.phone)}` : a?.email ? `Write to ${a.email}` : "Ask the admissions office"}.`,
  },
  hi: {
    title: "अपनी प्रोफ़ाइल अपने नाम करें",
    lede: "आपके माता-पिता या अभिभावक ने आपके लिए पूछताछ शुरू की थी। अब आप 18 साल के हैं, इसलिए यह आपकी है। आपको बताई गई संदर्भ संख्या, अपनी जन्मतिथि और वह संपर्क दें जिसका आप उपयोग करना चाहते हैं। हम उस पर कोड भेजेंगे।",
    reference: "संदर्भ संख्या",
    referenceHint: "यह NA-27-000123 जैसी दिखती है। यह आपके माता-पिता के खाते के पेज पर है।",
    dob: "आपकी जन्मतिथि",
    contact: "आपका अपना मोबाइल नंबर या ईमेल पता",
    contactHint: "आपके माता-पिता का नहीं। हम उस पर एक बार का कोड भेजेंगे।",
    send: "मुझे कोड भेजें",
    help: (a) => `अटक गए? ${a?.phone ? `प्रवेश कार्यालय को ${tight(a.phone)} पर फ़ोन करें` : a?.email ? `${a.email} पर लिखें` : "प्रवेश कार्यालय से पूछें"}।`,
  },
};

type Search = Promise<{ lang?: string; error?: string; wait?: string }>;

export async function generateMetadata({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  return pageTitle(lang, COPY[lang].title);
}

export default async function Claim({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const c = COPY[lang];
  const siteKey = (() => {
    try {
      return otpConfig().turnstileSiteKey;
    } catch {
      return "";
    }
  })();
  const error = lookup(CLAIM_ERRORS, q.error, lang, q.wait);
  // After a refusal the reference that was typed is still there.
  const typed = q.error ? readTyped((await cookies()).get(TYPED_COOKIE)?.value) : {};
  const field = q.error === "invalid_identifier" ? "contact" : q.error === "invalid" || q.error === "not_adult" ? "dob" : null;
  return (
    <PublicFrame lang={lang} path="/claim">
      <MarginRow>
        <H1>{c.title}</H1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.lede}</p>
        {error && !field ? <Say tone="hot" alert>{error}</Say> : null}
        {asksOffice(q.error) ? <AdmissionsLinks contact={admissionsContact()} /> : null}
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        {siteKey ? (
          <form method="post" action="/api/v1/claim/start">
            <input type="hidden" name="lang" value={lang} />
            <div className="grid gap-3.5">
              <Input name="reference" label={c.reference} hint={c.referenceHint} autoComplete="off" autoCapitalize="characters" maxLength={40} required defaultValue={typed.ref} />
              <DobFields lang={lang} legend={c.dob} error={field === "dob" ? error : undefined} />
              <Input name="identifier" label={c.contact} hint={c.contactHint} autoComplete="off" maxLength={254} required error={field === "contact" ? error : undefined} autoFocus={field === "contact"} />
            </div>
            <Turnstile siteKey={siteKey} />
            <Button variant="primary" wide className="mt-3.5" type="submit">
              {c.send}
            </Button>
          </form>
        ) : (
          <p role="status" className="text-lead">
            {c.help(admissionsContact())}
          </p>
        )}
      </MarginRow>
    </PublicFrame>
  );
}
