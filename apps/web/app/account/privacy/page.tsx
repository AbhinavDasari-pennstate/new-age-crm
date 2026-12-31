import { Notice } from "../../../components/leads/notice";
import { PortalLinks } from "../../../components/portal/links";
import { Pick, TextArea } from "../../../components/leads/field";
import { Button } from "../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { fmtDate, fmtDM } from "../../../lib/dates";
import { parseLang } from "../../../lib/messages";
import { LogOut, SignInFrame } from "../../../lib/portal";
import { myPrivacyProfiles, privacyRequests, type MyProfile, type RequestRow } from "../../../lib/privacy-api";
import { kindName, outcomeName, pcopy, pfill, privacyDone, privacyError, statusName } from "../../../lib/privacy-copy";
import { openRequestText } from "../../../lib/privacy-crypto";
import { requireSession } from "../../../lib/session-server";

export const dynamic = "force-dynamic";

type Search = Promise<{ lang?: string; done?: string; error?: string; withdraw?: string }>;

// Privacy and Consent (blueprint 7.34), for the applicant and for the parent or guardian who holds the link. What the college holds, what
// was agreed to with a one-tap withdrawal, a file of the person's own data, and the four requests. Every profile the account may view is
// its own section: a sibling's information never appears under another's. The Data Protection Officer's contact closes the page.
export default async function AccountPrivacy({ searchParams }: { searchParams: Search }) {
  const session = await requireSession("applicant");
  const q = await searchParams;
  const lang = q.lang ? parseLang(q.lang) : (session.lang ?? "en");
  const t = pcopy(lang);
  let profiles: MyProfile[] = [];
  let requests: RequestRow[] = [];
  let failed = false;
  try {
    [profiles, requests] = await Promise.all([myPrivacyProfiles(session), privacyRequests(session)]);
  } catch {
    failed = true;
  }
  const replies = new Map(await Promise.all(requests.map(async (r) => [r.id, await openRequestText(r.lead_id, r.response_enc)] as const)));
  const withdraw = q.withdraw === "done" ? { tone: "ok" as const, text: t("doneWithdrawn") } : q.withdraw === "not_given" ? { tone: "warn" as const, text: t("wAlready") } : q.withdraw === "denied" ? { tone: "warn" as const, text: t("errNoAccess") } : q.withdraw === "failed" ? { tone: "warn" as const, text: t("errFailed") } : null;
  const mine = (p: MyProfile) => requests.filter((r) => r.lead_id === p.lead_id);
  const kinds = ["correction", "erasure", "grievance", "nomination"] as const;
  const kindOption = { correction: "myKindCorrection", erasure: "myKindErasure", grievance: "myKindGrievance", nomination: "myKindNomination" } as const;

  return (
    <SignInFrame lang={lang} path="/account/privacy" explicitLang>
      <PortalLinks lang={lang} current="/account/privacy" />
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{t("myTitle")}</h1>
        <p className="mt-1 mb-1 text-lead text-mut">{t("mySub")}</p>
        {/* No profile left (an approved erasure restricted it) means no enquiry to go back to: the page below says where to start again. */}
        {profiles.length === 0 && !failed ? null : (
          <a href={lang === "hi" ? "/account?lang=hi" : "/account"} className="inline-flex min-h-11 items-center text-pri underline underline-offset-4">{t("myBack")}</a>
        )}
      </MarginRow>
      <Notice done={privacyDone(q.done, lang)} error={privacyError(q.error, lang) ?? (failed ? t("errFailed") : null)} />
      {withdraw ? (
        <MarginRow columnClassName="pt-1">
          <p role="status" className="text-lead" data-testid="withdraw-note">
            <StatusText tone={withdraw.tone}>{withdraw.text}</StatusText>
          </p>
        </MarginRow>
      ) : null}
      {profiles.length === 0 && !failed ? (
        <MarginRow columnClassName="pt-3">
          <p className="text-lead text-mut">{t("myNone")}</p>
          <p>
            <a href={lang === "hi" ? "/enquire?lang=hi" : "/enquire"} className="inline-flex min-h-11 items-center text-pri underline underline-offset-4">{t("myMakeEnquiry")}</a>
          </p>
        </MarginRow>
      ) : null}
      {profiles.map((p) => (
        <section key={p.lead_id} aria-label={`${p.first_name ?? ""} ${p.enquiry_ref}`.trim()}>
          <MarginHeading>{p.first_name ?? <span className="font-sans tabular-nums">{p.enquiry_ref}</span>}</MarginHeading>
          <MarginRow margin={<span className="block pt-1 font-semibold text-mar-ink">{t("myRef")}</span>} columnClassName="pb-2">
            <p className="text-lead tabular-nums">{p.enquiry_ref}</p>
            {p.contact_masked ? (
              <p className="text-body text-mut">
                {t("myContact")}: {p.contact_masked}
              </p>
            ) : null}
            <p className="mt-1 text-body text-mut">{t("myHoldLede")}</p>
          </MarginRow>

          <MarginRow columnClassName="pb-1">
            <h3 className="font-serif text-name font-semibold">{t("myConsents")}</h3>
            <p className="text-body text-mut">{t("myConsentsLede")}</p>
          </MarginRow>
          {p.consents.map((k) => (
            <MarginRow key={k.purpose} margin={<MarginNote strong={fmtDM(k.since, lang)} />} marginClassName="pt-1.5">
              <p className="py-1 text-lead">
                <b className="font-semibold">{k.label[lang] ?? k.label.en ?? k.purpose}</b>
                <br />
                <StatusText tone={k.state === "given" ? "ok" : "muted"}>
                  {k.state === "given" ? t("given") : k.state === "withdrawn" ? t("withdrawn") : pfill(t("retired"), { date: fmtDate(k.superseded_at ?? k.since, lang) })}
                </StatusText>
                {k.state === "superseded" ? null : <span className="text-body text-mut"> {pfill(t("since"), { date: fmtDate(k.since, lang) })}</span>}
              </p>
              {k.state === "given" && p.can_withdraw && k.purpose.startsWith("marketing_") ? <p className="mb-1 text-body text-mut">{t("myStopsOnly")}</p> : null}
              {k.state === "given" && p.can_withdraw && k.purpose === "counselling_contact" ? <p className="mb-1 text-body text-mut">{t("myStopsCounselling")}</p> : null}
              {k.state === "given" && p.can_withdraw ? (
                <form method="post" action="/api/v1/account/consent/withdraw">
                  <input type="hidden" name="lead_id" value={p.lead_id} />
                  <input type="hidden" name="purpose" value={k.purpose} />
                  <input type="hidden" name="lang" value={lang} />
                  <input type="hidden" name="next" value="privacy" />
                  <Button variant="secondary" type="submit" aria-label={`${t("withdrawFor")} ${k.label[lang] ?? k.label.en ?? k.purpose}`}>
                    {t("withdraw")}
                  </Button>
                </form>
              ) : null}
            </MarginRow>
          ))}
          {p.consents.some((k) => k.state === "given") && !p.can_withdraw ? (
            <MarginRow columnClassName="pb-2">
              <p className="text-body text-mut">{t("myOnlyHolder")}</p>
            </MarginRow>
          ) : null}

          <MarginRow columnClassName="pt-3 pb-2">
            <h3 className="font-serif text-name font-semibold">{t("myDownloadTitle")}</h3>
            <p className="mb-2 text-body text-mut">{t("myDownloadLede")}</p>
            <form method="post" action="/account/privacy/export">
              <input type="hidden" name="lead_id" value={p.lead_id} />
              <input type="hidden" name="lang" value={lang} />
              <Button variant="secondary" type="submit" wrap>{t("myDownload")}</Button>
            </form>
          </MarginRow>

          <MarginRow columnClassName="pt-3 pb-2">
            <h3 className="font-serif text-name font-semibold">{t("myAskTitle")}</h3>
            <p className="mb-2 text-body text-mut">{t("myAskLede")}</p>
            <form method="post" action="/account/privacy/request" className="grid max-w-md gap-3">
              <input type="hidden" name="lead_id" value={p.lead_id} />
              <input type="hidden" name="lang" value={lang} />
              <Pick name="kind" label={t("myKind")} defaultValue="correction">
                {kinds.map((k) => (
                  <option key={k} value={k}>{t(kindOption[k])}</option>
                ))}
              </Pick>
              <TextArea name="text" label={t("myText")} hint={t("myTextHint")} maxLength={4000} />
              <p className="text-note text-mut">{t("myErasureNote")}</p>
              <div>
                <Button variant="primary" type="submit" wrap>{t("mySend")}</Button>
              </div>
            </form>
          </MarginRow>

          <MarginRow columnClassName="pt-3 pb-2">
            <h3 className="font-serif text-name font-semibold">{t("myRequests")}</h3>
            {mine(p).length === 0 ? (
              <p className="text-body text-mut">{t("myNoRequests")}</p>
            ) : (
              <ul>
                {mine(p).map((r) => (
                  <li key={r.id} className="border-t border-line py-2">
                    <p className="text-lead">
                      <b className="font-semibold">{kindName(r.kind, lang)}</b>, {statusName(r.status, lang)}
                      {r.status !== "rejected" && outcomeName(r.outcome, lang) ? `, ${outcomeName(r.outcome, lang)}` : ""}
                    </p>
                    <p className="text-body text-mut">
                      {t("received")} {fmtDate(r.received_at, lang)}. {t("dueBy")} {fmtDate(r.due_at, lang)}.
                    </p>
                    {replies.get(r.id) ? <p className="mt-1 whitespace-pre-line text-body">{replies.get(r.id)}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </MarginRow>
        </section>
      ))}
      <MarginRow columnClassName="pt-3">
        <p className="text-body text-mut">{t("myDpoLede")}</p>
        <p className="mt-1 text-body text-mut">{t("myBoard")}</p>
      </MarginRow>
      <MarginRow columnClassName="pt-5">
        <LogOut lang={lang} />
      </MarginRow>
    </SignInFrame>
  );
}
