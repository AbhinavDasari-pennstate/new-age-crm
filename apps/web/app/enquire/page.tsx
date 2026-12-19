import { cookies } from "next/headers";
import { AgeGate, type AgeGateCopy } from "../../components/public/age-gate";
import { Button } from "../../components/ui/button";
import { Icon } from "../../components/ui/icon";
import { Input } from "../../components/ui/input";
import { MarginRow } from "../../components/ui/margin";
import { StatusText } from "../../components/ui/status-text";
import { enquiryConfig } from "../../lib/config";
import { ERROR_FIELD, enquiryError } from "../../lib/enquiry-copy";
import { ENQUIRY_COOKIE, isDraft } from "../../lib/enquiry-draft";
import { parseLang, type Lang } from "../../lib/messages";
import { loadCatalogue, loadNotice, pageTitle, UNAVAILABLE } from "../../lib/public-data";
import { PublicFrame } from "../../lib/public-frame";
import { SelectField } from "../../lib/select-field";
import { nowSeconds } from "../../lib/session-server";
import { openValue } from "../../lib/signed";
import { STATES } from "../../lib/states";

export const dynamic = "force-dynamic";

type Search = Promise<{ lang?: string; programme?: string; src?: string; error?: string; wait?: string }>;

type Copy = { title: string; heading: string; headingFor: (programme: string) => string; details: string; first: string; last: string; lastHint: string; state: string; stateChoose: string; programme: string; programmeNone: string; contact: string; contactHint: string; send: string; notOpen: string; needed: string; collects: string; gate: AgeGateCopy };
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Enquire",
    heading: "Enquire about admission",
    headingFor: (programme) => `Enquire about ${programme}`,
    details: "Your details",
    first: "First name",
    last: "Last name",
    lastHint: "Optional",
    state: "Your state",
    stateChoose: "Choose your state",
    programme: "The programme you are interested in",
    programmeNone: "Not sure yet",
    contact: "Your mobile number or email address",
    contactHint: "We send a one-time code to it. There is no password.",
    send: "Send me a code",
    notOpen: "Enquiries are not open on this server yet.",
    needed: "needed",
    collects: "What we collect",
    gate: {
      title: "Before we start",
      lede: "We ask your date of birth first, to know who needs to start this. It stays on this device until you send the form.",
      day: "Day",
      month: "Month",
      year: "Year",
      next: "Continue",
      invalid: "Check the date. Write the day, the month and the four digit year, for example 14, 3, 2006.",
      minorTitle: "A parent or guardian needs to start this for you",
      minorBody: "We cannot take your details yet. Send this link to your parent or guardian. It holds no information about you, and we have kept nothing.",
      shareLabel: "Send the link",
      shareText: "Please start an admission enquiry for me: {link}",
      whatsapp: "WhatsApp",
      sms: "SMS",
      copy: "Copy the link",
      copied: "Link copied.",
      linkLabel: "The link",
      change: "Change my date of birth",
      noscript: "This step needs JavaScript. Turn it on in your browser, or ask the admissions office to help you.",
    },
  },
  hi: {
    title: "पूछताछ",
    heading: "प्रवेश के बारे में पूछें",
    headingFor: (programme) => `${programme} के बारे में पूछें`,
    details: "आपकी जानकारी",
    first: "पहला नाम",
    last: "उपनाम",
    lastHint: "वैकल्पिक",
    state: "आपका राज्य",
    stateChoose: "अपना राज्य चुनें",
    programme: "जिस कार्यक्रम में आपकी रुचि है",
    programmeNone: "अभी पक्का नहीं",
    contact: "आपका मोबाइल नंबर या ईमेल पता",
    contactHint: "हम उस पर एक बार का कोड भेजेंगे। कोई पासवर्ड नहीं है।",
    send: "मुझे कोड भेजें",
    notOpen: "इस सर्वर पर पूछताछ अभी चालू नहीं है।",
    needed: "ज़रूरी",
    collects: "हम क्या लेते हैं",
    gate: {
      title: "शुरू करने से पहले",
      lede: "हम पहले आपकी जन्मतिथि पूछते हैं, ताकि पता चले कि इसे कौन शुरू करे। आप फ़ॉर्म भेजें तब तक यह इसी डिवाइस पर रहती है।",
      day: "दिन",
      month: "महीना",
      year: "वर्ष",
      next: "आगे बढ़ें",
      invalid: "तारीख जाँचें। दिन, महीना और चार अंकों का वर्ष लिखें, जैसे 14, 3, 2006।",
      minorTitle: "आपके माता-पिता या अभिभावक को यह शुरू करना होगा",
      minorBody: "हम अभी आपकी जानकारी नहीं ले सकते। यह लिंक अपने माता-पिता या अभिभावक को भेजें। इसमें आपके बारे में कोई जानकारी नहीं है, और हमने कुछ भी नहीं रखा।",
      shareLabel: "लिंक भेजें",
      shareText: "कृपया मेरे लिए प्रवेश पूछताछ शुरू करें: {link}",
      whatsapp: "WhatsApp",
      sms: "SMS",
      copy: "लिंक कॉपी करें",
      copied: "लिंक कॉपी हो गया।",
      linkLabel: "लिंक",
      change: "मेरी जन्मतिथि बदलें",
      noscript: "इस चरण के लिए JavaScript चाहिए। अपने ब्राउज़र में उसे चालू करें, या प्रवेश कार्यालय से मदद माँगें।",
    },
  },
};

export async function generateMetadata({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  return pageTitle(lang, COPY[lang].title);
}

export default async function Enquire({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const c = COPY[lang];
  const frame = (children: React.ReactNode) => (
    <PublicFrame lang={lang} path="/enquire" query={{ programme: q.programme, src: q.src }} current="enquire">
      {children}
    </PublicFrame>
  );
  let cfg;
  try {
    cfg = enquiryConfig();
  } catch {
    return frame(
      <MarginRow columnClassName="pt-3">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{c.notOpen}</StatusText>
        </p>
      </MarginRow>,
    );
  }
  const [data, notice] = await Promise.all([loadCatalogue(), loadNotice(lang)]);
  if (data === null || notice === null) {
    return frame(
      <MarginRow columnClassName="pt-3">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{UNAVAILABLE[lang]}</StatusText>
        </p>
      </MarginRow>,
    );
  }
  // What was typed when the last attempt was refused: kept in a sealed cookie on this server, never in the address.
  const kept = openValue<unknown>((await cookies()).get(ENQUIRY_COOKIE)?.value, cfg.sessionSecret, "enquiry", nowSeconds());
  const draft = isDraft(kept) ? kept : null;
  const picked = data.programmes.find((p) => p.slug === q.programme)?.id ?? draft?.programmeId ?? "";
  const error = enquiryError(q.error, q.wait, lang);
  // An error about one box is shown under that box (and the box takes the focus); the rest are about the whole form.
  const errorField = q.error ? ERROR_FIELD[q.error] : undefined;
  const programmeName = data.programmes.find((p) => p.id === picked)?.name[lang];
  const source = q.src === "widget" ? "widget" : "web_enquiry";
  const form = (
    <form id="enquiry-form" method="post" action="/api/v1/enquiry/start">
      <input type="hidden" name="notice_id" value={notice.id} />
      <input type="hidden" name="source" value={source} />
      <input type="hidden" name="lang" value={lang} />
      <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{programmeName ? c.headingFor(programmeName) : c.heading}</h1>
      <h2 className="mt-3 font-serif text-section font-semibold text-pri">{notice.body.title}</h2>
      <p className="mt-2 mb-2 text-lead text-mut">{notice.body.intro}</p>
      <details className="group mb-3">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-lead font-semibold text-pri">
          {c.collects}
          <Icon name="chevron" className="transition-transform group-open:rotate-90 motion-reduce:transition-none" />
        </summary>
        <ul className="list-disc pl-5 text-lead">
          {notice.body.fields.map((f) => (
            <li key={f.key}>{f.label}</li>
          ))}
        </ul>
      </details>
      {error && !errorField ? (
        <p role="alert" className="mb-3 text-lead font-semibold text-hot">
          {error}
        </p>
      ) : null}
      <fieldset className="mb-3">
        <legend className="sr-only">{notice.body.title}</legend>
        {notice.body.purposes.map((p) => (
          <label key={p.purpose} className="flex min-h-11 items-start gap-3 py-2">
            <input type="checkbox" name="purpose" value={p.purpose} required={p.required} defaultChecked={draft?.noticeId === notice.id && draft.purposes.includes(p.purpose)} className="mt-0.5 size-6 flex-none accent-[var(--na-pri)]" />
            <span className="text-lead">
              <b className="font-semibold">{p.label}</b>
              {p.required ? <StatusText tone="muted"> ({c.needed})</StatusText> : null}
              <br />
              <span className="text-body text-mut">{p.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="mb-4 text-body text-mut">{notice.body.withdrawal}</p>
      <h2 className="mb-2 font-serif text-section font-semibold text-pri">{c.details}</h2>
      <div className="grid gap-3.5">
        <Input name="first_name" label={c.first} autoComplete="given-name" defaultValue={draft?.firstName} maxLength={100} required error={errorField === "first_name" ? error : undefined} autoFocus={errorField === "first_name"} />
        <Input name="last_name" label={c.last} hint={c.lastHint} autoComplete="family-name" defaultValue={draft?.lastName} maxLength={100} />
        <SelectField name="state" label={c.state} defaultValue={draft?.state ?? ""} required autoComplete="address-level1" error={errorField === "state" ? error : undefined} autoFocus={errorField === "state"}>
          <option value="">{c.stateChoose}</option>
          {STATES.map((s) => (
            <option key={s[0]} value={s[0]}>
              {lang === "hi" ? s[1] : s[0]}
            </option>
          ))}
        </SelectField>
        <SelectField name="programme" label={c.programme} defaultValue={picked}>
          <option value="">{c.programmeNone}</option>
          {data.programmes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name[lang]}
            </option>
          ))}
        </SelectField>
        <Input name="identifier" label={c.contact} hint={c.contactHint} autoComplete="off" defaultValue={draft?.contact} maxLength={254} required error={errorField === "identifier" ? error : undefined} autoFocus={errorField === "identifier"} />
      </div>
      <div className="cf-turnstile mt-3.5" data-sitekey={cfg.turnstileSiteKey} dangerouslySetInnerHTML={{ __html: "" }} />
      <Button variant="primary" wide className="mt-3.5" type="submit">
        {c.send}
      </Button>
    </form>
  );
  const script = process.env.TURNSTILE_SCRIPT_URL?.trim() || "https://challenges.cloudflare.com/turnstile/v0/api.js";
  return frame(
    <MarginRow columnClassName="pt-1">
      <AgeGate lang={lang} copy={c.gate} programme={q.programme && /^[a-z0-9-]{1,63}$/.test(q.programme) ? q.programme : null} initialDob={draft && /^\d{4}-\d{2}-\d{2}$/.test(draft.dob) ? draft.dob : null} scriptSrc={script}>
        {form}
      </AgeGate>
    </MarginRow>,
  );
}
