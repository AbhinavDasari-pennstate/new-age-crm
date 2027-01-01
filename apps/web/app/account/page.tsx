import { formatDate, formatDateShort } from "@newage/core/enquiry-client";
import { agreeBelow, ApplicationBlock, linkedHere } from "../../components/apply/account-block";
import { BreachBanner } from "../../components/breach-banner";
import { LinkedView } from "../../components/portal/linked-view";
import { PortalLinks } from "../../components/portal/links";
import { Button } from "../../components/ui/button";
import { Icon } from "../../components/ui/icon";
import { MarginHeading, MarginNote, MarginRow } from "../../components/ui/margin";
import { StatusText } from "../../components/ui/status-text";
import { readMine, readOptions } from "../../lib/apply-page";
import { parseMyEnquiry } from "../../lib/my-enquiry";
import { parseMyProfiles } from "../../lib/my-profiles";
import { admissionsContact, baseConfig } from "../../lib/config";
import type { MyPayments } from "../../lib/payments";
import { AdmissionsLinks, Say } from "../../lib/page-bits";
import { loadNotice } from "../../lib/public-data";
import { DocumentsLink, documentsAsked } from "./documents/link";
import { ParentAccount } from "./parent-view";
import { parseLang, type Lang } from "../../lib/messages";
import { LogOut, SignInFrame } from "../../lib/portal";
import { ptext } from "../../lib/privacy-copy";
import { pt } from "../../lib/portal-copy";
import { api, requireSession } from "../../lib/session-server";

export const dynamic = "force-dynamic";

type Copy = {
  title: string; none: string; enquire: string; thanks: string; reference: string; referenceHint: string; programmes: string; noProgramme: string; contact: string;
  consents: string; consentsLede: string; given: string; withdrawn: string; superseded: (d: string | null) => string; parentKeeps: string; withdrawnNext: string; frozen: (d: string) => string; giveTitle: string; giveLede: string; give: string; givenNow: string; giveFailed: string; claimTitle: string; claimOpen: (d: string) => string; claimRecovery: string; claimRecoveryHow: string; claimGo: string; since: (d: string, v: number) => string; withdraw: string; withdrawnNow: string; notGiven: string; denied: string; unavailable: string;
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
    superseded: (d) => (d ? `Ended on ${d}, when the profile became yours` : "Ended when the profile became yours"),
    withdrawnNext: "If you did this by mistake, or want the college to answer you again, ask the admissions office. They will help you start again.",
    parentKeeps: "Your parent or guardian can see your name, your reference number, your fees and payments and any offer, and can pay fees for you. They cannot see anything else.",
    frozen: (d) => `Your profile is on hold. Your date of birth, once checked, shows that you are under 18, and no parent or guardian is linked to it. Nobody at the college can see it. It will be erased on ${d} unless a parent or guardian starts it for you. To keep it, your parent or guardian asks the admissions office for the link to start it.`,
    giveTitle: "Agree for yourself",
    giveLede: "Your parent or guardian agreed for you before. Those agreements ended when you turned 18. Choose what you agree to now. Nothing is ticked for you.",
    give: "Save my choices",
    givenNow: "Saved. Thank you.",
    giveFailed: "That did not save. Choose at least the first box, or try again in a few minutes.",
    claimTitle: "Taking over your profile",
    claimOpen: (d) => `Your request is open. Choose how to confirm who you are. You have until ${d}.`,
    claimRecovery: "A counsellor is checking your identity. When they approve, the profile becomes yours on this page. If the request shows as open again, they could not confirm you: ask the admissions office.",
    claimRecoveryHow: "To finish, show an identity document to a counsellor. Visit the admissions office, or call to arrange a video call.",
    claimGo: "Choose how to confirm",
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
    superseded: (d) => (d ? `${d} को समाप्त हुई, जब प्रोफ़ाइल आपकी हो गई` : "प्रोफ़ाइल आपकी होने पर समाप्त हुई"),
    withdrawnNext: "यदि यह गलती से हुआ, या आप चाहते हैं कि कॉलेज आपको फिर जवाब दे, तो प्रवेश कार्यालय से पूछें। वे आपको दोबारा शुरू करने में मदद करेंगे।",
    parentKeeps: "आपके माता-पिता या अभिभावक आपका नाम, संदर्भ संख्या, आपकी फ़ीस और भुगतान, और कोई प्रस्ताव देख सकते हैं, और आपके लिए फ़ीस भर सकते हैं। इसके अलावा वे कुछ नहीं देख सकते।",
    frozen: (d) => `आपकी प्रोफ़ाइल रोकी गई है। जाँच के बाद आपकी जन्मतिथि बताती है कि आप 18 साल से कम के हैं, और इससे कोई माता-पिता या अभिभावक नहीं जुड़ा है। कॉलेज में कोई इसे नहीं देख सकता। यदि कोई माता-पिता या अभिभावक इसे आपके लिए शुरू नहीं करते, तो यह ${d} को मिटा दी जाएगी। इसे बचाने के लिए आपके माता-पिता या अभिभावक प्रवेश कार्यालय से इसे शुरू करने का लिंक माँगें।`,
    giveTitle: "अपनी ओर से सहमति दें",
    giveLede: "पहले आपके माता-पिता या अभिभावक ने आपकी ओर से सहमति दी थी। 18 साल के होते ही वे सहमतियाँ समाप्त हो गईं। अब चुनें कि आप किस पर सहमत हैं। कोई भी विकल्प आपके लिए पहले से चुना हुआ नहीं है।",
    give: "मेरे चुनाव सहेजें",
    givenNow: "सहेज लिया। धन्यवाद।",
    giveFailed: "यह सहेजा नहीं जा सका। कम से कम पहला बॉक्स चुनें, या कुछ मिनट बाद दोबारा कोशिश करें।",
    claimTitle: "आपकी प्रोफ़ाइल आपके पास आ रही है",
    claimOpen: (d) => `आपका अनुरोध खुला है। अपनी पहचान की पुष्टि का तरीका चुनें। आपके पास ${d} तक का समय है।`,
    claimRecovery: "एक काउंसलर आपकी पहचान जाँच रहा है। मंज़ूरी मिलते ही प्रोफ़ाइल इसी पेज पर आपकी हो जाएगी। अगर अनुरोध फिर से खुला दिखे, तो वे आपकी पुष्टि नहीं कर सके: प्रवेश कार्यालय से पूछें।",
    claimRecoveryHow: "पूरा करने के लिए किसी काउंसलर को पहचान का दस्तावेज़ दिखाएँ। प्रवेश कार्यालय आएँ, या वीडियो कॉल तय करने के लिए फ़ोन करें।",
    claimGo: "पुष्टि का तरीका चुनें",
    since: (d, v) => `${d} से, सूचना संस्करण ${v}`,
    withdraw: "यह सहमति वापस लें",
    withdrawnNow: "हो गया। वह सहमति वापस ले ली गई है।",
    notGiven: "वह सहमति चालू नहीं थी।",
    denied: "आप इसे नहीं बदल सकते।",
    unavailable: "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।",
  },
};

type Search = Promise<{ lang?: string; done?: string; withdraw?: string; child?: string; added?: string; give?: string; error?: string }>;

export default async function Account({ searchParams }: { searchParams: Search }) {
  const session = await requireSession("applicant");
  const q = await searchParams;
  const lang = q.lang ? parseLang(q.lang) : (session.lang ?? "en");
  const c = COPY[lang];
  // Which kind of account this is: a parent (each child they own), a student claiming a profile, or a person with one enquiry of their own.
  const me = await api(session, "my_profiles").then(parseMyProfiles, () => null);
  // The applications of one profile; null when they cannot be read, and the block then says so.
  // The fees are read only while one of them waits on a fee: nothing then says due of money already paid or waited for.
  const applications = (leadId: string) =>
    Promise.all([readMine(session), readOptions(session, leadId)]).then(async ([mine, options]) => {
      const waits = mine.some((a) => a.lead_id === leadId && (a.status === "submitted" || a.status === "accepted"));
      return { mine, options, fees: waits ? await api<MyPayments>(session, "my_payments", { p_lead_id: leadId }).catch(() => null) : null };
    }, () => null);
  if (me?.kind === "parent") {
    const owned = me.profiles.filter((p) => p.role === "owner");
    const shown = owned.find((p) => p.leadId === q.child) ?? owned.find((p) => p.leadId === q.added) ?? owned[0];
    const data = shown ? await applications(shown.leadId) : null;
    // What is asked is said on each application's own documents step, and on a line of its own where no step here says it.
    const asked = await documentsAsked(session);
    const block = shown ? <ApplicationBlock lang={lang} leadId={shown.leadId} child data={data} admissions={admissionsContact()} documents={asked} /> : null;
    return (
      <SignInFrame lang={lang} path="/account" query={{ child: q.child, added: q.added }} explicitLang>
        <PortalLinks lang={lang} current="/account" child={shown?.leadId} />
        <ParentAccount lang={lang} me={me} child={q.child} added={q.added} withdraw={q.withdraw} agreeBelow={!!shown && agreeBelow(data, shown)} appUrl={baseConfig().appUrl} admissions={admissionsContact()} application={block} documents={<DocumentsLink asked={asked} here={shown ? linkedHere(data, shown.leadId) : []} lang={lang} />} linkedView={(id) => <LinkedView session={session} lang={lang} leadId={id} admissions={admissionsContact()} />} />
        <BreachBanner session={session} lang={lang} />
      </SignInFrame>
    );
  }
  let mine = null;
  let failed = false;
  try {
    mine = parseMyEnquiry(await api(session, "my_enquiry"));
  } catch {
    failed = true;
  }
  const data = mine && !mine.frozen ? await applications(mine.leadId) : null;
  const asked = await documentsAsked(session);
  const regive = mine?.consents.some((k) => k.state === "superseded") ? await loadNotice(lang) : null;
  const note = q.give === "done" ? c.givenNow : q.give === "failed" ? c.giveFailed : q.withdraw === "done" ? c.withdrawnNow : q.withdraw === "not_given" ? c.notGiven : q.withdraw === "denied" ? c.denied : q.withdraw === "failed" ? c.unavailable : null;
  const removal = q.done === "parent_removed" ? ({ tone: "ok", key: "removed" } as const) : q.done === "parent_none" ? ({ tone: "warn", key: "removeNone" } as const)
    : q.error === "parent_denied" ? ({ tone: "warn", key: "removeDenied" } as const) : q.error === "parent_failed" ? ({ tone: "warn", key: "removeFailed" } as const) : null;
  return (
    <SignInFrame lang={lang} path="/account" query={{ done: q.done }} explicitLang>
      <PortalLinks lang={lang} current="/account" />
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        {q.done === "1" && mine ? (
          <p role="status" className="mt-2 text-lead">
            <StatusText tone="ok">{c.thanks}</StatusText>
          </p>
        ) : null}
        {note ? (
          <p role="status" className="mt-2 text-lead">
            <StatusText tone={q.withdraw === "done" || q.give === "done" ? "ok" : "warn"}>{note}</StatusText>
          </p>
        ) : null}
        {removal ? (
          <p role="status" className="mt-2 text-lead">
            <StatusText tone={removal.tone}>{pt(lang, removal.key)}</StatusText>
          </p>
        ) : null}
        {q.withdraw === "done" && mine && agreeBelow(data, mine) ? (
          <p className="mt-1 mb-1 text-body text-mut">{pt(lang, "agreeBelow")}</p>
        ) : q.withdraw === "done" ? (
          <>
            <p className="mt-1 mb-1 text-body text-mut">{c.withdrawnNext}</p>
            <AdmissionsLinks contact={admissionsContact()} />
          </>
        ) : null}
        {failed ? (
          <p role="status" className="mt-2 text-lead">
            <StatusText tone="warn">{c.unavailable}</StatusText>
          </p>
        ) : null}
      </MarginRow>
      <BreachBanner session={session} lang={lang} />
      <DocumentsLink asked={asked} here={mine ? linkedHere(data, mine.leadId) : []} lang={lang} />
      {me?.claim && me.profiles.length === 0 ? (
        <>
          <MarginHeading>{c.claimTitle}</MarginHeading>
          <MarginRow>
            <p className="mb-3 text-lead" data-testid="claim-status">
              {me.claim.recoveryRequested ? c.claimRecovery : c.claimOpen(formatDate(me.claim.windowEndsOn.slice(0, 10), lang))}
            </p>
            {me.claim.recoveryRequested ? (
              <>
                <p className="mb-1 text-lead" data-testid="claim-how">
                  {c.claimRecoveryHow}
                </p>
                <AdmissionsLinks contact={admissionsContact()} />
              </>
            ) : (
              <Button variant="primary" asChild>
                <a href={lang === "hi" ? "/claim/identify?lang=hi" : "/claim/identify"}>{c.claimGo}</a>
              </Button>
            )}
          </MarginRow>
        </>
      ) : null}
      {mine?.frozen ? (
        <MarginRow columnClassName="pt-3">
          <Say tone="warn">{c.frozen(formatDate(mine.frozen.eraseOn.slice(0, 10), lang))}</Say>
          <AdmissionsLinks contact={admissionsContact()} />
        </MarginRow>
      ) : null}
      {mine && !mine.frozen ? <ApplicationBlock lang={lang} leadId={mine.leadId} data={data} admissions={admissionsContact()} documents={asked} /> : null}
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
          {mine.parentLinked ? (
            <>
              <MarginHeading>{pt(lang, "parentTitle")}</MarginHeading>
              <MarginRow>
                <p className="text-body text-mut" data-testid="parent-keeps">
                  {c.parentKeeps}
                </p>
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-x-3 text-lead font-semibold text-pri">
                    {pt(lang, "removeSummary")}
                    <Icon name="chevron" className="text-mut transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                  </summary>
                  <p className="mb-2 text-lead">{pt(lang, "removeWhat")}</p>
                  <form method="post" action="/api/v1/account/parent-link/remove">
                    <input type="hidden" name="lead_id" value={mine.leadId} />
                    <input type="hidden" name="lang" value={lang} />
                    <Button type="submit">{pt(lang, "removeButton")}</Button>
                  </form>
                </details>
              </MarginRow>
            </>
          ) : null}
          <MarginHeading>{c.consents}</MarginHeading>
          <MarginRow>
            <p className="mb-2 text-body text-mut">{c.consentsLede}</p>
          </MarginRow>
          {mine.consents.map((k) => (
            <MarginRow key={k.purpose} margin={<MarginNote strong={formatDate(k.since.slice(0, 10), lang).replace(/ \d{4}$/, "")} short={formatDateShort(k.since.slice(0, 10), lang)} />} marginClassName="pt-1.5">
              <p className="py-1 text-lead">
                <b className="font-semibold">{k.label[lang]}</b>
                <br />
                <StatusText tone={k.state === "given" ? "ok" : "muted"}>{k.state === "given" ? c.given : k.state === "withdrawn" ? c.withdrawn : c.superseded(k.supersededAt ? formatDate(k.supersededAt.slice(0, 10), lang) : null)}</StatusText>
                {k.state === "superseded" ? null : <span className="text-body text-mut"> {c.since(formatDate(k.since.slice(0, 10), lang), k.noticeVersion)}</span>}
              </p>
              {k.state === "given" ? (
                <form method="post" action="/api/v1/account/consent/withdraw">
                  <input type="hidden" name="lead_id" value={mine.leadId} />
                  <input type="hidden" name="purpose" value={k.purpose} />
                  <input type="hidden" name="lang" value={lang} />
                  <Button variant="secondary" type="submit" className="mt-2" aria-label={`${c.withdraw}: ${k.label[lang]}`}>
                    {c.withdraw}
                  </Button>
                </form>
              ) : null}
            </MarginRow>
          ))}
          {regive ? (
            <>
              <MarginHeading>{c.giveTitle}</MarginHeading>
              <MarginRow>
                <form method="post" action="/api/v1/account/consent/give">
                  <input type="hidden" name="lead_id" value={mine.leadId} />
                  <input type="hidden" name="notice_id" value={regive.id} />
                  <input type="hidden" name="lang" value={lang} />
                  <p className="mb-2 text-body text-mut">{c.giveLede}</p>
                  <fieldset className="mb-3">
                    <legend className="sr-only">{c.giveTitle}</legend>
                    {regive.body.purposes.map((p) => (
                      <label key={p.purpose} className="flex min-h-11 items-start gap-3 py-2">
                        <input type="checkbox" name="purpose" value={p.purpose} required={p.required} className="mt-0.5 size-6 flex-none accent-[var(--na-pri)]" />
                        <span className="text-lead">
                          <b className="font-semibold">{p.label}</b>
                          <br />
                          <span className="text-body text-mut">{p.detail}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <Button variant="primary" type="submit">
                    {c.give}
                  </Button>
                </form>
              </MarginRow>
            </>
          ) : null}
        </>
      ) : failed || (me?.claim && me.profiles.length === 0) ? null : (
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
