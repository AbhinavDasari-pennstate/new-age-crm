import { formatDate, formatDateShort, type Lang } from "@newage/core/enquiry-client";
import { Fragment, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow } from "../../components/ui/margin";
import { StatusText } from "../../components/ui/status-text";
import type { LinkedProfile, MyProfiles, OwnedProfile } from "../../lib/my-profiles";
import type { Admissions } from "../../lib/config";
import { AdmissionsLinks, Say } from "../../lib/page-bits";
import { LogOut } from "../../lib/portal";
import { pt } from "../../lib/portal-copy";

// The account of a parent (blueprint 7.0 steps 5 to 8): each child they own, one at a time, with a switcher when there is more
// than one. Every child has its own consents, so a withdrawal here is for the child shown.
type Copy = {
  title: string; added: (n: string) => string; unverified: string; finish: string; switchLabel: string; reference: string; referenceHint: string; contact: string;
  programmes: string; noProgramme: string; consents: string; consentsLede: string; given: string; withdrawn: string; superseded: string; since: (d: string) => string; byParent: string;
  withdraw: string; withdrawnNow: string; notGiven: string; denied: string; unavailable: string; add: string; turning: string; linkedTitle: string; linked: (n: string, ref: string, d: string | null) => string; canPay: string; withdrawnNext: string; giveRef: (n: string, ref: string) => string; giveRefAfter: string;
  t18: { open: (n: string, d: string) => string; recovery: (n: string) => string };
};
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Your children",
    added: (n) => `Added. ${n} is on your account and the college will contact you.`,
    unverified: "You have not finished confirming that you are an adult. Do that to add your child.",
    finish: "Finish confirming",
    switchLabel: "Switch child",
    reference: "Ref. no.",
    referenceHint: "Quote this reference number when you write to the college.",
    contact: "Your verified contact",
    programmes: "Programmes asked about",
    noProgramme: "No programme chosen yet.",
    consents: "What you agreed to",
    consentsLede: "These are your agreements for this child. You can take back any of them at any time. We then stop, and keep a record that you did.",
    given: "Agreed",
    withdrawn: "Withdrawn",
    superseded: "Replaced by your child",
    since: (d) => `since ${d}`,
    byParent: "given by you",
    withdraw: "Withdraw this consent",
    withdrawnNow: "Done. That consent is withdrawn.",
    notGiven: "That consent was not active.",
    denied: "You cannot change that.",
    unavailable: "That did not work. Try again in a few minutes.",
    add: "Add another child",
    turning: "Turning 18",
    linkedTitle: "Now deciding for themselves",
    linked: (n, ref, d) => `${n} (ref. ${ref}) ${d ? `took over their own profile on ${d}` : "has taken over their own profile"} and now decides for themselves. What you agreed to for them has ended. Here you see their name and reference number, their fees and payments, and any offer.`,
    canPay: "You can still pay fees for them.",
    withdrawnNext: "If you did this by mistake, or want the college to answer about this child again, ask the admissions office. They will help you start again.",
    giveRef: (n, ref) => `Give ${n} the reference number ${ref} and this address:`,
    giveRefAfter: "They use their own phone or email there.",
    t18: {
      open: (n, d) => `${n} is 18 now. The profile passes to ${n} when they confirm who they are. They have until ${d}. After that date the college reminds you both every week, and the profile stays with you until they do. Until then the college sends no promotional messages.`,
      recovery: (n) => `${n} asked for help confirming who they are. A counsellor is checking. When they approve, the profile becomes theirs and this page will say so. If the request shows as open again, the counsellor could not confirm them: ask the admissions office.`,
    },
  },
  hi: {
    title: "आपके बच्चे",
    added: (n) => `जोड़ दिया गया। ${n} आपके खाते में है और कॉलेज आपसे संपर्क करेगा।`,
    unverified: "आपने यह पुष्टि पूरी नहीं की कि आप वयस्क हैं। अपने बच्चे को जोड़ने के लिए इसे पूरा करें।",
    finish: "पुष्टि पूरी करें",
    switchLabel: "बच्चा बदलें",
    reference: "संदर्भ सं.",
    referenceHint: "कॉलेज को लिखते समय यह संदर्भ संख्या बताएँ।",
    contact: "आपका सत्यापित संपर्क",
    programmes: "जिन कार्यक्रमों के बारे में पूछा",
    noProgramme: "अभी कोई कार्यक्रम नहीं चुना।",
    consents: "आपने किस पर सहमति दी",
    consentsLede: "ये इस बच्चे के लिए आपकी सहमतियाँ हैं। आप इनमें से कोई भी कभी भी वापस ले सकते हैं। फिर हम रुक जाते हैं, और इसका रिकॉर्ड रखते हैं।",
    given: "सहमत",
    withdrawn: "वापस ली गई",
    superseded: "आपके बच्चे की सहमति ने जगह ली",
    since: (d) => `${d} से`,
    byParent: "आपके द्वारा दी गई",
    withdraw: "यह सहमति वापस लें",
    withdrawnNow: "हो गया। वह सहमति वापस ले ली गई है।",
    notGiven: "वह सहमति चालू नहीं थी।",
    denied: "आप इसे नहीं बदल सकते।",
    unavailable: "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।",
    add: "एक और बच्चा जोड़ें",
    turning: "18 साल का होना",
    linkedTitle: "अब खुद फ़ैसला लेते हैं",
    linked: (n, ref, d) => `${n} (संदर्भ ${ref}) ${d ? `ने ${d} को अपनी प्रोफ़ाइल अपने नाम कर ली` : "ने अपनी प्रोफ़ाइल अपने नाम कर ली है"} और अब अपने फ़ैसले खुद लेते हैं। उनके लिए आपने जो सहमतियाँ दी थीं वे समाप्त हो गईं। यहाँ आप उनका नाम और संदर्भ संख्या, उनकी फ़ीस और भुगतान, और कोई प्रस्ताव देख सकते हैं।`,
    canPay: "आप अब भी उनकी फ़ीस भर सकते हैं।",
    withdrawnNext: "यदि यह गलती से हुआ, या आप चाहते हैं कि कॉलेज इस बच्चे के बारे में फिर जवाब दे, तो प्रवेश कार्यालय से पूछें। वे आपको दोबारा शुरू करने में मदद करेंगे।",
    giveRef: (n, ref) => `${n} को संदर्भ संख्या ${ref} और यह पता दें:`,
    giveRefAfter: "वे वहाँ अपने फ़ोन या ईमेल का उपयोग करते हैं।",
    t18: {
      open: (n, d) => `${n} अब 18 साल के हैं। जब ${n} अपनी पहचान की पुष्टि करेंगे तब प्रोफ़ाइल उनके पास चली जाएगी। उनके पास ${d} तक का समय है। उस तारीख़ के बाद कॉलेज हर हफ़्ते आप दोनों को याद दिलाएगा, और जब तक वे ऐसा नहीं करते प्रोफ़ाइल आपके पास रहेगी। तब तक कॉलेज कोई प्रचार संदेश नहीं भेजेगा।`,
      recovery: (n) => `${n} ने पहचान की पुष्टि में मदद माँगी है। एक काउंसलर जाँच रहा है। मंज़ूरी मिलते ही प्रोफ़ाइल उनकी हो जाएगी और यह पेज इसे दिखा देगा। अगर अनुरोध फिर से खुला दिखे, तो काउंसलर उनकी पुष्टि नहीं कर सका: प्रवेश कार्यालय से पूछें।`,
    },
  },
};

const noteFor = (w: string | undefined, c: Copy): { tone: "ok" | "warn"; text: string } | null =>
  w === "done" ? { tone: "ok", text: c.withdrawnNow } : w === "not_given" ? { tone: "warn", text: c.notGiven } : w === "denied" ? { tone: "warn", text: c.denied } : w === "failed" ? { tone: "warn", text: c.unavailable } : null;

export function ParentAccount({ lang, me, child, added, withdraw, agreeBelow, appUrl, admissions, application, documents, linkedView }: { lang: Lang; me: MyProfiles; child: string | undefined; added: string | undefined; withdraw: string | undefined; agreeBelow: boolean; appUrl: string; admissions: Admissions | null; application: ReactNode; documents: ReactNode; linkedView: (leadId: string) => ReactNode }) {
  const c = COPY[lang];
  const owned = me.profiles.filter((p): p is OwnedProfile => p.role === "owner");
  const linked = me.profiles.filter((p): p is LinkedProfile => p.role === "adult_linked");
  const shown = owned.find((p) => p.leadId === child) ?? owned.find((p) => p.leadId === added) ?? owned[0];
  const note = noteFor(withdraw, c);
  const justAdded = owned.find((p) => p.leadId === added);
  const dateOf = (iso: string): string => formatDate(iso.slice(0, 10), lang);
  return (
    <>
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        {justAdded ? <Say tone="ok">{c.added(justAdded.firstName)}</Say> : null}
        {note ? <Say tone={note.tone}>{note.text}</Say> : null}
        {withdraw === "done" && agreeBelow ? (
          <p className="mb-1 text-body text-mut">{pt(lang, "agreeBelow")}</p>
        ) : withdraw === "done" ? (
          <>
            <p className="mb-1 text-body text-mut">{c.withdrawnNext}</p>
            <AdmissionsLinks contact={admissions} />
          </>
        ) : null}
        {!me.verified ? <Say tone="warn">{c.unverified}</Say> : null}
        {!me.verified ? (
          <p className="mb-2">
            <Button variant="primary" asChild>
              <a href={lang === "hi" ? "/parent/identify?lang=hi" : "/parent/identify"}>{c.finish}</a>
            </Button>
          </p>
        ) : null}
      </MarginRow>
      {owned.length > 1 ? (
        <MarginRow columnClassName="pt-1">
          <nav aria-label={c.switchLabel}>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {owned.map((p) => (
                <li key={p.leadId}>
                  {p.leadId === shown?.leadId ? (
                    <span aria-current="page" className="inline-grid min-h-11 content-center text-lead font-semibold">
                      {p.firstName}
                    </span>
                  ) : (
                    <a className="inline-grid min-h-11 min-w-11 content-center text-lead text-pri underline underline-offset-4" href={`/account?child=${p.leadId}${lang === "hi" ? "&lang=hi" : ""}`}>
                      {p.firstName}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        </MarginRow>
      ) : null}
      {shown ? (
        <>
          <MarginRow margin={<b className="block pt-3 font-semibold text-mar-ink">{c.reference}</b>} columnClassName="pt-3">
            <p className="text-lead font-semibold">
              {shown.firstName} {shown.lastName}
            </p>
            <p className="text-[18px] leading-[1.4] font-semibold tabular-nums" data-testid="enquiry-ref">
              {shown.enquiryRef}
            </p>
            <p className="text-body text-mut">{c.referenceHint}</p>
            {shown.contactMasked ? (
              <p className="mt-1 text-body text-mut">
                {c.contact}: {shown.contactMasked}
              </p>
            ) : null}
          </MarginRow>
          {shown.turning18 ? (
            <>
              <MarginHeading>{c.turning}</MarginHeading>
              <MarginRow
                margin={shown.turning18.recoveryRequested ? undefined : <MarginNote strong={dateOf(shown.turning18.windowEndsOn).replace(/ \d{4}$/, "")} short={formatDateShort(shown.turning18.windowEndsOn.slice(0, 10), lang)} />}
                marginClassName="pt-1.5"
              >
                <p className="mb-2 text-lead" data-testid="turning18">
                  {shown.turning18.recoveryRequested ? c.t18.recovery(shown.firstName) : c.t18.open(shown.firstName, dateOf(shown.turning18.windowEndsOn))}
                </p>
                {shown.turning18.recoveryRequested ? null : (
                  <p className="mb-2 text-lead" data-testid="claim-address">
                    {c.giveRef(shown.firstName, shown.enquiryRef)}
                    <br />
                    <a className="inline-block min-h-11 break-all py-2 text-pri underline underline-offset-4" href={`${appUrl}/claim${lang === "hi" ? "?lang=hi" : ""}`}>
                      {appUrl}/claim
                    </a>
                    <br />
                    {c.giveRefAfter}
                  </p>
                )}
              </MarginRow>
            </>
          ) : null}
          {application}
          <MarginHeading>{c.programmes}</MarginHeading>
          <MarginRow>
            {shown.programmes.length === 0 ? (
              <p className="text-lead text-mut">{c.noProgramme}</p>
            ) : (
              <ul className="list-disc pl-5 text-lead">
                {shown.programmes.map((p) => (
                  <li key={p.slug}>{p.name[lang]}</li>
                ))}
              </ul>
            )}
          </MarginRow>
          <MarginHeading>{c.consents}</MarginHeading>
          <MarginRow>
            <p className="mb-2 text-body text-mut">{c.consentsLede}</p>
          </MarginRow>
          {shown.consents.map((k) => (
            <MarginRow key={k.purpose} margin={<MarginNote strong={dateOf(k.since).replace(/ \d{4}$/, "")} short={formatDateShort(k.since.slice(0, 10), lang)} />} marginClassName="pt-1.5">
              <p className="py-1 text-lead">
                <b className="font-semibold">{k.label[lang]}</b>
                <br />
                <StatusText tone={k.state === "given" ? "ok" : "muted"}>{k.state === "given" ? c.given : k.state === "withdrawn" ? c.withdrawn : c.superseded}</StatusText>
                <span className="text-body text-mut"> {c.since(dateOf(k.since))}</span>
              </p>
              {k.state === "given" ? (
                <form method="post" action="/api/v1/account/consent/withdraw">
                  <input type="hidden" name="lead_id" value={shown.leadId} />
                  <input type="hidden" name="purpose" value={k.purpose} />
                  <input type="hidden" name="lang" value={lang} />
                  <input type="hidden" name="child" value={shown.leadId} />
                  <Button variant="secondary" type="submit" className="mt-2" aria-label={`${c.withdraw}: ${k.label[lang]} (${shown.firstName})`}>
                    {c.withdraw}
                  </Button>
                </form>
              ) : null}
            </MarginRow>
          ))}
        </>
      ) : null}
      {documents}
      {linked.length > 0 ? (
        <>
          <MarginHeading>{c.linkedTitle}</MarginHeading>
          {linked.map((p) => (
            <Fragment key={p.leadId}>
              <MarginRow>
                <p className="py-1 text-lead">
                  {c.linked(`${p.firstName} ${p.lastName}`.trim(), p.enquiryRef, p.handedOverAt ? dateOf(p.handedOverAt) : null)} {p.canPay ? c.canPay : null}
                </p>
              </MarginRow>
              {linkedView(p.leadId)}
            </Fragment>
          ))}
        </>
      ) : null}
      {me.verified ? (
        <MarginRow columnClassName="pt-4">
          <Button variant="primary" asChild>
            <a href={lang === "hi" ? "/parent/consent?lang=hi" : "/parent/consent"}>{c.add}</a>
          </Button>
        </MarginRow>
      ) : null}
      <MarginRow columnClassName="pt-5">
        <LogOut lang={lang} />
      </MarginRow>
    </>
  );
}
