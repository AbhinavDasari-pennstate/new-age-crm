import { Button } from "../../../components/ui/button";
import { PortalLinks } from "../../../components/portal/links";
import { MarginHeading, MarginRow } from "../../../components/ui/margin";
import { DIGILOCKER_TYPES, documentsRuntime } from "@newage/core/documents";
import { admissionsContact, baseConfig } from "../../../lib/config";
import { fmtDM } from "../../../lib/dates";
import { askedCount, documentRows, parseMyDocuments } from "../../../lib/documents";
import { askLine, copy, fetchLine, statusLine } from "../../../lib/documents-copy";
import { parseLang } from "../../../lib/messages";
import { AdmissionsLinks, H1, Say } from "../../../lib/page-bits";
import { SignInFrame } from "../../../lib/portal";
import { digiLockerDocuments } from "../../../lib/services";
import { api, requireSession } from "../../../lib/session-server";
import { RefreshWhileChecking, UploadControl } from "./upload-control";

export const dynamic = "force-dynamic";

type Search = Promise<{ lang?: string; error?: string; done?: string; dl?: string; doc?: string; app?: string }>;

// The applicant's documents: every file each application asks for, what became of what was sent, and the upload. A parent
// sees each child they own. The database decides whose files these are.
export default async function Documents({ searchParams }: { searchParams: Search }) {
  const session = await requireSession("applicant");
  const q = await searchParams;
  const lang = q.lang ? parseLang(q.lang) : (session.lang ?? "en");
  const c = copy(lang);
  const mine = await api(session, "my_documents").then(parseMyDocuments, () => null);
  // No file store yet (staging and production, until AWS exists): the list still shows, with nothing to send with.
  const sending = documentsRuntime(process.env) !== null;
  const contact = admissionsContact();
  // Fetching needs the college's approval, a gateway on this server and somewhere to keep the file.
  const fetching = sending && mine?.digilocker === true && digiLockerDocuments(baseConfig()) !== null;
  const off = (
    <>
      <Say tone="warn">{c.off}</Say>
      <AdmissionsLinks contact={contact} />
    </>
  );
  const applications = (mine?.applications ?? []).map((app) => ({ app, rows: documentRows(app, Date.now()) }));
  const canSend = sending && applications.some((a) => a.app.open);
  const asked = applications.reduce((n, a) => n + askedCount(a.rows), 0);
  const notRemoved = { too_late: c.remove.too_late, closed: c.remove.closed, denied: c.remove.denied, remove_failed: c.remove.failed }[q.error ?? ""];
  return (
    <SignInFrame lang={lang} path="/account/documents" explicitLang>
      <PortalLinks lang={lang} />
      <MarginRow>
        <H1>{c.title}</H1>
        {asked > 0 ? <p className="mt-1 text-lead font-semibold">{c.asked.count(asked)}</p> : null}
        {canSend ? (
          <>
            <p className="mt-1 text-lead">{c.lede}</p>
            <p className="mt-1 text-body text-mut">{c.aadhaar}</p>
          </>
        ) : null}
        <p>
          <a href={lang === "hi" ? "/account?lang=hi" : "/account"} className="inline-flex min-h-11 items-center text-pri underline underline-offset-4">{c.back}</a>
        </p>
        {q.error === "open" ? <Say tone="warn" alert>{c.openFailed}</Say> : null}
        {notRemoved ? <Say tone="warn" alert>{notRemoved}</Say> : null}
        {q.done === "removed" ? <Say tone="ok">{c.remove.done}</Say> : null}
        {sending ? <noscript>{off}</noscript> : off}
        {!mine ? <Say tone="warn">{c.loadFailed}</Say> : applications.length === 0 ? <p className="mt-2 text-lead text-mut">{c.none}</p> : null}
      </MarginRow>
      <RefreshWhileChecking active={applications.some((a) => a.rows.some((r) => r.status.kind === "checking"))} />
      {applications.map(({ app, rows }) => {
        const heading = app.child ? c.childApplication(app.child, app.number) : c.application(app.number);
        const back = app.id === q.app ? fetchLine(q.dl, q.doc, sending && app.open, lang) : null;
        // "We are checking the file" is not left beside a row that has moved on.
        const said = back?.ok && !rows.some((r) => r.type === q.doc && r.status.kind === "checking") ? null : back;
        return (
          <section key={app.id} id={`application-${app.id}`} aria-label={heading}>
            {/* The number ends the heading in both languages. It is read back over the phone, so it never breaks at a hyphen. */}
            <MarginHeading>{app.number ? <>{heading.slice(0, -app.number.length)}<span className="whitespace-nowrap">{app.number}</span></> : heading}</MarginHeading>
            <MarginRow>
              <p className="text-body text-mut">{app.programmes.map((p) => p[lang]).join(", ")}</p>
              {said ? <Say tone={said.ok ? "ok" : "warn"} alert={!said.ok}>{said.text}</Say> : null}
              {app.consentNeeded ? (
                <>
                  <Say tone="warn">{c.consentNeeded}</Say>
                  <a href={`/account/application/${app.id}${lang === "hi" ? "?lang=hi" : ""}`} className="inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4">{c.agree}</a>
                </>
              ) : !app.open ? (
                <>
                  <Say tone="warn">{c.closed}</Say>
                  <AdmissionsLinks contact={contact} />
                </>
              ) : null}
              {app.required.length === 0 ? <p className="my-2 text-lead">{c.noList}</p> : null}
            </MarginRow>
            {rows.map((row) => {
              const name = c.names[row.type];
              const label = app.child ? `${name} (${app.child})` : name;
              const line = statusLine(row.status, sending && row.canSend, lang);
              return (
                <MarginRow key={row.type} margin={row.sentAt ? <b className="block font-semibold text-mar-ink">{fmtDM(row.sentAt, lang)}</b> : null} marginClassName="pt-4" columnClassName="py-3">
                  <div data-testid={`document-${row.type}`}>
                    <h3 className="text-lead font-semibold">{name}</h3>
                    {row.group === "if_applies" || row.group === "nri_foreign" ? <p className="text-small text-mut">{c.group[row.group]}</p> : null}
                    {/* Why it is asked for. A file being checked has answered it for now, and a sent back file says why itself. */}
                    {row.ask && row.status.kind !== "checking" && row.status.kind !== "rejected" ? <p className="mb-1 break-words text-lead">{askLine(row.ask, lang)}</p> : null}
                    <UploadControl
                      lang={lang} applicationId={app.id} docType={row.type} label={label} canSend={sending && row.canSend} again={row.sentAt !== null || row.openId !== null} todo={row.todo}
                      tone={line.tone} text={row.ask?.reason === "missing" && row.status.kind === "none" ? "" : line.text} earlier={row.openId ? c.status.earlier : null} hasEarlier={row.hasEarlier}
                    >
                      {fetching && row.canSend && row.status.kind !== "digilocker" && row.status.kind !== "checking" && (DIGILOCKER_TYPES as readonly string[]).includes(row.type) ? (
                        <form method="post" action="/api/v1/digilocker/start">
                          <input type="hidden" name="for" value="documents" />
                          <input type="hidden" name="application_id" value={app.id} />
                          <input type="hidden" name="doc_type" value={row.type} />
                          <input type="hidden" name="lang" value={lang} />
                          <Button type="submit" aria-label={`${c.fetch.button}: ${label}`}>{c.fetch.button}</Button>
                        </form>
                      ) : null}
                      {sending && row.openId ? (
                        <form method="post" action="/api/v1/documents/open" target="_blank">
                          <input type="hidden" name="document_id" value={row.openId} />
                          <input type="hidden" name="lang" value={lang} />
                          <Button type="submit" aria-label={`${c.send.open}: ${label}`}>{c.send.open}</Button>
                        </form>
                      ) : null}
                    </UploadControl>
                    {/* It asks first, and needs no script: the question opens, and its button posts. */}
                    {row.removeId ? (
                      <details>
                        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center text-lead font-semibold text-pri underline underline-offset-4" aria-label={`${c.remove.button}: ${label}`}>
                          {c.remove.button}
                        </summary>
                        <p className="mb-2 text-lead">{c.remove.question}</p>
                        <form method="post" action="/api/v1/documents/remove">
                          <input type="hidden" name="document_id" value={row.removeId} />
                          <input type="hidden" name="lang" value={lang} />
                          <Button type="submit" aria-label={`${c.remove.yes}: ${label}`}>{c.remove.yes}</Button>
                        </form>
                      </details>
                    ) : null}
                  </div>
                </MarginRow>
              );
            })}
          </section>
        );
      })}
    </SignInFrame>
  );
}
