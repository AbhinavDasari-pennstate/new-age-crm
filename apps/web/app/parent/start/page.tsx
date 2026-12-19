import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginRow } from "../../../components/ui/margin";
import { admissionsContact, enquiryConfig, type Admissions } from "../../../lib/config";
import { parseLang, type Lang } from "../../../lib/messages";
import { H1, Say } from "../../../lib/page-bits";
import { lookup, START_ERRORS } from "../../../lib/parent-copy";
import { hintOf, linkRefOf } from "../../../lib/parent-flow";
import { loadParentPath, pageTitle } from "../../../lib/public-data";
import { link, PublicFrame } from "../../../lib/public-frame";
import { Turnstile } from "../../../lib/turnstile";

export const dynamic = "force-dynamic";

// Where the link a young person forwards lands (blueprint 7.0 step 5). The GET reads the link's two parts, asks the database
// whether the path is open, and writes nothing and sets no cookie. Open, it asks the parent for a contact and sends a code. Closed
// (no recorded lawyer sign-off, or not set up, or the database cannot be asked), it is a page that gives the admissions office, so
// the link is never a dead end. The random id and the programme hint carry on to the next step; neither names anyone.
// A number with no break in it, so a narrow phone never leaves "+91" at the end of one line and the rest on the next.
const tight = (number: string): string => number.replace(/ /g, "\u00a0");
type Copy = {
  closedTitle: string; help: (a: Admissions | null) => string; browse: string;
  title: string; lede: string; contact: string; contactHint: string; send: string; note: string;
};
const COPY: Record<Lang, Copy> = {
  en: {
    closedTitle: "Parent-led enquiries are not open yet",
    help: (a) => {
      const reach = a?.phone && a.email ? `Call the admissions office on ${tight(a.phone)} or write to ${a.email}` : a?.phone ? `Call the admissions office on ${tight(a.phone)}` : a?.email ? `Write to the admissions office at ${a.email}` : "Ask the admissions office at the college";
      return `You can't enquire for your child online yet. ${reach} and they will help you. You can also read about the programmes, fees and scholarships.`;
    },
    browse: "See the programmes",
    title: "Start an enquiry for your child",
    lede: "Your child asked you to do this. We first check your contact and that you are an adult. Nothing about your child is stored until you have read the notice and agreed, on the last step.",
    contact: "Your mobile number or email address",
    contactHint: "We send a one-time code to it. There is no password.",
    send: "Send me a code",
    note: "Your child is under 18, so a parent or legal guardian starts this.",
  },
  hi: {
    closedTitle: "अभिभावक की ओर से पूछताछ अभी शुरू नहीं हुई है",
    help: (a) => {
      const reach = a?.phone && a.email ? `प्रवेश कार्यालय को ${tight(a.phone)} पर फ़ोन करें या ${a.email} पर लिखें` : a?.phone ? `प्रवेश कार्यालय को ${tight(a.phone)} पर फ़ोन करें` : a?.email ? `प्रवेश कार्यालय को ${a.email} पर लिखें` : "कॉलेज के प्रवेश कार्यालय से पूछें";
      return `अभी आप अपने बच्चे की ओर से ऑनलाइन पूछताछ नहीं कर सकते। ${reach}, वे आपकी मदद करेंगे। आप कार्यक्रम, फ़ीस और छात्रवृत्तियों के बारे में भी पढ़ सकते हैं।`;
    },
    browse: "कार्यक्रम देखें",
    title: "अपने बच्चे के लिए पूछताछ शुरू करें",
    lede: "आपके बच्चे ने आपसे यह करने को कहा है। हम पहले आपका संपर्क और यह जाँचते हैं कि आप वयस्क हैं। आखिरी चरण में सूचना पढ़कर आपके सहमत होने तक आपके बच्चे के बारे में कुछ भी सहेजा नहीं जाता।",
    contact: "आपका मोबाइल नंबर या ईमेल पता",
    contactHint: "हम उस पर एक बार का कोड भेजेंगे। कोई पासवर्ड नहीं है।",
    send: "मुझे कोड भेजें",
    note: "आपका बच्चा 18 साल से कम का है, इसलिए माता-पिता या कानूनी अभिभावक इसे शुरू करते हैं।",
  },
};

type Search = Promise<{ lang?: string; r?: string; p?: string; error?: string; wait?: string }>;

export async function generateMetadata({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  return pageTitle(lang, COPY[lang].title);
}

export default async function ParentStart({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const c = COPY[lang];
  const linkRef = linkRefOf(q.r);
  const hint = hintOf(q.p);
  const frame = (children: React.ReactNode) => (
    <PublicFrame lang={lang} path="/parent/start" query={{ r: linkRef ?? undefined, p: hint ?? undefined }}>
      {children}
    </PublicFrame>
  );
  let cfg;
  try {
    cfg = enquiryConfig();
  } catch {
    cfg = null;
  }
  const path = cfg ? await loadParentPath() : null;
  if (!cfg || !path?.open) {
    const a = admissionsContact();
    const linkClass = "inline-grid min-h-11 content-center text-pri underline underline-offset-4";
    return frame(
      <MarginRow>
        <H1>{c.closedTitle}</H1>
        <p className={a ? "mt-2 mb-1 text-lead text-mut" : "mt-2 mb-3 text-lead text-mut"}>{c.help(a)}</p>
        {a ? (
          <p className="mb-3 flex flex-col">
            {a.phone ? (
              <a className={linkClass} href={`tel:${a.phone.replace(/[^\d+]/g, "")}`}>
                {a.phone}
              </a>
            ) : null}
            {a.email ? (
              <a className={linkClass} href={`mailto:${a.email}`}>
                {a.email}
              </a>
            ) : null}
          </p>
        ) : null}
        <Button variant="primary" asChild>
          <a href={link(lang, "/programmes")}>{c.browse}</a>
        </Button>
      </MarginRow>,
    );
  }
  const error = lookup(START_ERRORS, q.error, lang, q.wait);
  const field = q.error === "invalid_identifier" ? error : undefined;
  return frame(
    <MarginRow>
      <H1>{c.title}</H1>
      <p className="mt-2 mb-3 text-lead text-mut">{c.lede}</p>
      {error && !field ? <Say tone="hot" alert>{error}</Say> : null}
      <form method="post" action="/api/v1/parent/start">
        <input type="hidden" name="lang" value={lang} />
        {linkRef ? <input type="hidden" name="r" value={linkRef} /> : null}
        {hint ? <input type="hidden" name="p" value={hint} /> : null}
        <Input name="identifier" label={c.contact} hint={c.contactHint} autoComplete="off" maxLength={254} required error={field} autoFocus={!!field} />
        <Turnstile siteKey={cfg.turnstileSiteKey} />
        <Button variant="primary" wide className="mt-3.5" type="submit">
          {c.send}
        </Button>
      </form>
      <p className="mt-3 text-body text-mut">{c.note}</p>
    </MarginRow>,
  );
}
