import { formatDate, formatDateShort } from "@newage/core/enquiry-client";
import { Button } from "../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow } from "../../components/ui/margin";
import { StatusText } from "../../components/ui/status-text";
import { parseMyEnquiry } from "../../lib/my-enquiry";
import { parseLang, type Lang } from "../../lib/messages";
import { LogOut, SignInFrame } from "../../lib/portal";
import { ptext } from "../../lib/privacy-copy";
import { api, requireSession } from "../../lib/session-server";

export const dynamic = "force-dynamic";

type Copy = {
  title: string; none: string; enquire: string; thanks: string; reference: string; referenceHint: string; programmes: string; noProgramme: string; contact: string;
  consents: string; consentsLede: string; given: string; withdrawn: string; since: (d: string, v: number) => string; withdraw: string; withdrawnNow: string; notGiven: string; denied: string; unavailable: string;
};
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Your enquiry",
    none: "You do not have an enquiry yet.",
    enquire: "Make an enquiry",
    thanks: "Thank you. Your enquiry is recorded and the college will contact you.",
    reference: "Ref. no.",
    referenceHint: "Quote this reference number when you write to the college.",
    programmes: "Programmes you asked about",
    noProgramme: "You have not chosen a programme yet.",
    contact: "Verified contact",
    consents: "What you agreed to",
    consentsLede: "You can take back any of these at any time. We then stop, and keep a record that you did.",
    given: "Agreed",
    withdrawn: "Withdrawn",
    since: (d, v) => `since ${d}, notice version ${v}`,
    withdraw: "Withdraw this consent",
    withdrawnNow: "Done. That consent is withdrawn.",
    notGiven: "That consent was not active.",
    denied: "You cannot change that.",
    unavailable: "That did not work. Try again in a few minutes.",
  },
  hi: {
    title: "आपकी पूछताछ",
    none: "आपकी अभी कोई पूछताछ नहीं है।",
    enquire: "पूछताछ करें",
    thanks: "धन्यवाद। आपकी पूछताछ दर्ज हो गई है और कॉलेज आपसे संपर्क करेगा।",
    reference: "संदर्भ सं.",
    referenceHint: "कॉलेज को लिखते समय यह संदर्भ संख्या बताएँ।",
    programmes: "जिन कार्यक्रमों के बारे में आपने पूछा",
    noProgramme: "आपने अभी कोई कार्यक्रम नहीं चुना है।",
    contact: "सत्यापित संपर्क",
    consents: "आपने किस पर सहमति दी",
    consentsLede: "आप इनमें से कोई भी कभी भी वापस ले सकते हैं। फिर हम रुक जाते हैं, और इसका रिकॉर्ड रखते हैं।",
    given: "सहमत",
    withdrawn: "वापस ली गई",
    since: (d, v) => `${d} से, सूचना संस्करण ${v}`,
    withdraw: "यह सहमति वापस लें",
    withdrawnNow: "हो गया। वह सहमति वापस ले ली गई है।",
    notGiven: "वह सहमति चालू नहीं थी।",
    denied: "आप इसे नहीं बदल सकते।",
    unavailable: "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।",
  },
};

type Search = Promise<{ lang?: string; done?: string; withdraw?: string }>;

export default async function Account({ searchParams }: { searchParams: Search }) {
  const session = await requireSession("applicant");
  const q = await searchParams;
  const lang = q.lang ? parseLang(q.lang) : (session.lang ?? "en");
  const c = COPY[lang];
  let mine = null;
  let failed = false;
  try {
    mine = parseMyEnquiry(await api(session, "my_enquiry"));
  } catch {
    failed = true;
  }
  const note = q.withdraw === "done" ? c.withdrawnNow : q.withdraw === "not_given" ? c.notGiven : q.withdraw === "denied" ? c.denied : q.withdraw === "failed" ? c.unavailable : null;
  return (
    <SignInFrame lang={lang} path="/account" query={{ done: q.done }} explicitLang>
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        {q.done === "1" && mine ? (
          <p role="status" className="mt-2 text-lead">
            <StatusText tone="ok">{c.thanks}</StatusText>
          </p>
        ) : null}
        {note ? (
          <p role="status" className="mt-2 text-lead">
            <StatusText tone={q.withdraw === "done" ? "ok" : "warn"}>{note}</StatusText>
          </p>
        ) : null}
        {failed ? (
          <p role="status" className="mt-2 text-lead">
            <StatusText tone="warn">{c.unavailable}</StatusText>
          </p>
        ) : null}
      </MarginRow>
      {mine ? (
        <>
          <MarginRow margin={<b className="block pt-3 font-semibold text-mar-ink">{c.reference}</b>} columnClassName="pt-3">
            <p className="text-[18px] leading-[1.4] font-semibold tabular-nums" data-testid="enquiry-ref">
              {mine.enquiryRef}
            </p>
            <p className="text-body text-mut">{c.referenceHint}</p>
            {mine.contactMasked ? (
              <p className="mt-1 text-body text-mut">
                {c.contact}: {mine.contactMasked}
              </p>
            ) : null}
          </MarginRow>
          <MarginHeading>{c.programmes}</MarginHeading>
          <MarginRow>
            {mine.programmes.length === 0 ? (
              <p className="text-lead text-mut">{c.noProgramme}</p>
            ) : (
              <ul className="list-disc pl-5 text-lead">
                {mine.programmes.map((p) => (
                  <li key={p.slug}>{p.name[lang]}</li>
                ))}
              </ul>
            )}
          </MarginRow>
          <MarginHeading>{c.consents}</MarginHeading>
          <MarginRow>
            <p className="mb-2 text-body text-mut">{c.consentsLede}</p>
          </MarginRow>
          {mine.consents.map((k) => (
            <MarginRow key={k.purpose} margin={<MarginNote strong={formatDate(k.since.slice(0, 10), lang).replace(/ \d{4}$/, "")} short={formatDateShort(k.since.slice(0, 10), lang)} />} marginClassName="pt-1.5">
              <p className="py-1 text-lead">
                <b className="font-semibold">{k.label[lang]}</b>
                <br />
                <StatusText tone={k.state === "given" ? "ok" : "muted"}>{k.state === "given" ? c.given : c.withdrawn}</StatusText>
                <span className="text-body text-mut"> {c.since(formatDate(k.since.slice(0, 10), lang), k.noticeVersion)}</span>
              </p>
              {k.state === "given" ? (
                <form method="post" action="/api/v1/account/consent/withdraw">
                  <input type="hidden" name="lead_id" value={mine.leadId} />
                  <input type="hidden" name="purpose" value={k.purpose} />
                  <input type="hidden" name="lang" value={lang} />
                  <Button variant="secondary" type="submit" aria-label={`${c.withdraw}: ${k.label[lang]}`}>
                    {c.withdraw}
                  </Button>
                </form>
              ) : null}
            </MarginRow>
          ))}
        </>
      ) : failed ? null : (
        <MarginRow columnClassName="pt-3">
          <p className="mb-3 text-lead text-mut">{c.none}</p>
          <Button variant="primary" asChild>
            <a href={lang === "hi" ? "/enquire?lang=hi" : "/enquire"}>{c.enquire}</a>
          </Button>
        </MarginRow>
      )}
      {mine ? (
        <MarginRow columnClassName="pt-3">
          <a href={lang === "hi" ? "/account/privacy?lang=hi" : "/account/privacy"} className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{ptext(lang, "myLink")}</a>
        </MarginRow>
      ) : null}
      <MarginRow columnClassName="pt-5">
        <LogOut lang={lang} />
      </MarginRow>
    </SignInFrame>
  );
}
