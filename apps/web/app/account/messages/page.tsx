import type { SessionData } from "@newage/core/auth";
import { fromPgBytea } from "@newage/core/crypto";
import { fieldNames } from "@newage/core/messaging";
import { PortalLinks } from "../../../components/portal/links";
import { MarginHeading, MarginRow } from "../../../components/ui/margin";
import { admissionsContact } from "../../../lib/config";
import { fmtLong, fmtTime } from "../../../lib/dates";
import { contactCrypto } from "../../../lib/leads-crypto";
import { parseLang, type Lang } from "../../../lib/messages";
import { parseMyEnquiry } from "../../../lib/my-enquiry";
import { parseMyProfiles, type OwnedProfile } from "../../../lib/my-profiles";
import { AdmissionsLinks, H1, Say } from "../../../lib/page-bits";
import { LogOut, SignInFrame } from "../../../lib/portal";
import { pt, readText } from "../../../lib/portal-copy";
import { at } from "../../../lib/apply-copy";
import { api, requireSession } from "../../../lib/session-server";
import { withQuery } from "../../../lib/http";

export const dynamic = "force-dynamic";

type Message = { id: string; direction: "inbound" | "outbound"; kind: "whatsapp" | "sms" | "email"; body_enc: string | null; subject_id: string; occurred_at: string };
type Answer = { granted: true; messages: Message[] } | { granted: false; code: string };

/** A line's words, opened with what they are bound to; null when they cannot be, and the line then says so. */
async function open(m: Message): Promise<string | null> {
  if (!m.body_enc) return null;
  try {
    return await (await contactCrypto()).env.decrypt(fromPgBytea(m.body_enc), { field: fieldNames.body, subjectId: m.subject_id });
  } catch {
    return null;
  }
}

/** Whose thread: each child a parent owns, one at a time, or the person's own enquiry. */
async function whose(session: SessionData, child: string | undefined): Promise<{ children: OwnedProfile[]; leadId: string | null }> {
  const me = await api(session, "my_profiles").then(parseMyProfiles, () => null);
  if (me?.kind === "parent") {
    const children = me.profiles.filter((p): p is OwnedProfile => p.role === "owner");
    return { children, leadId: (children.find((p) => p.leadId === child) ?? children[0])?.leadId ?? null };
  }
  return { children: [], leadId: parseMyEnquiry(await api(session, "my_enquiry"))?.leadId ?? null };
}

// What was said between the college and this person on WhatsApp, SMS and email, newest last. Read only: they answer on their phone.
export default async function Messages({ searchParams }: { searchParams: Promise<{ lang?: string; child?: string }> }) {
  const session = await requireSession("applicant");
  const q = await searchParams;
  const lang: Lang = q.lang ? parseLang(q.lang) : (session.lang ?? "en");
  let children: OwnedProfile[] = [];
  let leadId: string | null = null;
  let answer: Answer | null = null;
  let failed = false;
  try {
    ({ children, leadId } = await whose(session, q.child));
    if (leadId) answer = await api<Answer>(session, "my_messages", { p_lead_id: leadId, p_limit: 100 });
    if (answer && !answer.granted) failed = true;
  } catch {
    failed = true;
  }
  const lines = await Promise.all((answer?.granted ? answer.messages : []).map(async (m) => ({ m, body: await open(m) })));
  const chosen = children.length ? (leadId ?? undefined) : undefined;

  return (
    <SignInFrame lang={lang} path="/account/messages" query={{ child: q.child }} explicitLang>
      <PortalLinks lang={lang} current="/account/messages" child={chosen} />
      <MarginRow>
        <H1>{pt(lang, "messagesTitle")}</H1>
        <p className="mt-1 text-body text-mut">{pt(lang, "howToAnswer")}</p>
        <AdmissionsLinks contact={admissionsContact()} />
      </MarginRow>
      {children.length > 1 ? (
        <MarginRow>
          <nav aria-label={pt(lang, "switchChild")}>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {children.map((p) => (
                <li key={p.leadId}>
                  {p.leadId === leadId ? (
                    <span aria-current="page" className="inline-grid min-h-11 content-center text-lead font-semibold">
                      {p.firstName}
                    </span>
                  ) : (
                    <a className="inline-grid min-h-11 min-w-11 content-center text-lead text-pri underline underline-offset-4" href={withQuery("/account/messages", { child: p.leadId, lang })}>
                      {p.firstName}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        </MarginRow>
      ) : null}
      {failed ? (
        <MarginRow>
          <Say tone="warn">{at(lang, "unavailable")}</Say>
        </MarginRow>
      ) : lines.length === 0 ? (
        <MarginRow>
          <p className="mt-2 text-lead text-mut">{pt(lang, "noMessages")}</p>
        </MarginRow>
      ) : (
        lines.map(({ m, body }, i) => {
          const day = fmtLong(m.occurred_at, lang);
          const prev = lines[i - 1]?.m;
          return (
            <div key={m.id}>
              {!prev || fmtLong(prev.occurred_at, lang) !== day ? <MarginHeading>{day}</MarginHeading> : null}
              <MarginRow margin={<b className="block font-semibold text-mar-ink">{fmtTime(m.occurred_at, lang)}</b>} marginClassName="pt-2.5">
                <div className="py-2" data-testid="message" data-direction={m.direction}>
                  <p className="text-lead font-semibold">{pt(lang, m.direction === "inbound" ? "you" : "college")}</p>
                  {body ? <p className="text-lead break-words whitespace-pre-wrap">{readText(body, lang)}</p> : <p className="text-lead text-mut">{pt(lang, "unopened")}</p>}
                </div>
              </MarginRow>
            </div>
          );
        })
      )}
      <MarginRow columnClassName="pt-5">
        <LogOut lang={lang} />
      </MarginRow>
    </SignInFrame>
  );
}
