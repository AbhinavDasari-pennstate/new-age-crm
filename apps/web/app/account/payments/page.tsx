import { PortalLinks } from "../../../components/portal/links";
import { PayLists } from "../../../components/portal/payments";
import { MarginHeading, MarginRow } from "../../../components/ui/margin";
import { admissionsContact } from "../../../lib/config";
import { withQuery } from "../../../lib/http";
import { parseLang } from "../../../lib/messages";
import { parseMyEnquiry } from "../../../lib/my-enquiry";
import { parseMyProfiles, type LinkedProfile, type OwnedProfile } from "../../../lib/my-profiles";
import { AdmissionsLinks, H1, Say } from "../../../lib/page-bits";
import type { MyPayments } from "../../../lib/payments";
import { errorText, pay } from "../../../lib/payments-copy";
import { onlineOpen } from "../../../lib/payments-server";
import { SignInFrame } from "../../../lib/portal";
import { pt } from "../../../lib/portal-copy";
import { api, requireSession } from "../../../lib/session-server";

export const dynamic = "force-dynamic";

type Search = Promise<{ lang?: string; child?: string; error?: string }>;

// What is due and what was paid: one person's own, or one child's at a time for a parent (a child they own, or an adult who still lets them
// pay). The database decides what is due and who may pay.
export default async function Payments({ searchParams }: { searchParams: Search }) {
  const session = await requireSession("applicant");
  const q = await searchParams;
  const lang = q.lang ? parseLang(q.lang) : (session.lang ?? "en");
  const me = await api(session, "my_profiles").then(parseMyProfiles, () => null);
  const parent = me?.kind === "parent";
  const children = parent ? me.profiles.filter((p): p is OwnedProfile | LinkedProfile => p.role === "owner" || p.canPay) : [];
  const child = (children.find((p) => p.leadId === q.child) ?? children[0])?.leadId;
  // Null when there is nothing to ask about; "failed" when it cannot be told who is asking.
  const leadId = parent ? (child ?? null) : await api(session, "my_enquiry").then((j) => parseMyEnquiry(j)?.leadId ?? null, () => "failed" as const);
  const view = !leadId || leadId === "failed" ? null : await api<MyPayments>(session, "my_payments", { p_lead_id: leadId }).catch(() => null);
  const admissions = admissionsContact();
  const cannot = leadId !== null && !view?.granted;
  return (
    <SignInFrame lang={lang} path="/account/payments" query={{ child }} explicitLang>
      <PortalLinks lang={lang} current="/account/payments" child={child} />
      <MarginRow>
        <H1>{pay(lang, "title")}</H1>
        {q.error ? <Say tone="warn" alert>{errorText(lang, q.error)}</Say> : null}
        {cannot ? (
          <>
            <Say tone="warn">{pay(lang, "cannotShow")}</Say>
            <AdmissionsLinks contact={admissions} />
          </>
        ) : !view?.granted || (view.due.length === 0 && view.payments.length === 0) ? (
          <p className="mt-2 text-lead text-mut">{pay(lang, "nothing")}</p>
        ) : null}
      </MarginRow>
      {children.length > 1 ? (
        <MarginRow columnClassName="pt-1">
          <nav aria-label={pt(lang, "switchChild")}>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {children.map((p) => (
                <li key={p.leadId}>
                  {p.leadId === child ? (
                    <span aria-current="page" className="inline-grid min-h-11 content-center text-lead font-semibold">{p.firstName}</span>
                  ) : (
                    <a className="inline-grid min-h-11 min-w-11 content-center text-lead text-pri underline underline-offset-4" href={withQuery("/account/payments", { child: p.leadId, lang })}>{p.firstName}</a>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        </MarginRow>
      ) : null}
      {view?.granted ? <PayLists v={view} lang={lang} online={onlineOpen(view)} admissions={admissions} child={parent ? child : undefined} heading={(text) => <MarginHeading>{text}</MarginHeading>} /> : null}
    </SignInFrame>
  );
}
