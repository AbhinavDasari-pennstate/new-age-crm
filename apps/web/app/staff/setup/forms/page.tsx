import { Notice } from "../../../../components/leads/notice";
import { Button } from "../../../../components/ui/button";
import { MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { toInputValue } from "../../../../lib/dates";
import { formStatus, intakeOpen, type FormList } from "../../../../lib/forms-builder";
import { errorText, ftext } from "../../../../lib/forms-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

export default async function ApplicationForms({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const q = await searchParams;
  const who = await api<{ roles?: string[] }>(session, "whoami");
  const roles = who.roles ?? [];
  const list = await api<FormList>(session, "list_application_forms");
  const title = ftext(lang, "navForms");

  if (!list.granted) {
    const unfinished = list.code === "mfa_required";
    return (
      <StaffFrame session={session} roles={roles} current="/staff/setup/forms" title={title}>
        <PageHeader title={title} hideTitleOnPhone />
        <MarginRow columnClassName="pt-2">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{ftext(lang, unfinished ? "unfinished" : "notYours")}</StatusText>
          </p>
          {unfinished ? (
            <a href="/staff/mfa" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{ftext(lang, "mfaLink")}</a>
          ) : null}
        </MarginRow>
      </StaffFrame>
    );
  }

  const programmes = list.programmes ?? [];
  const open = intakeOpen(await api<{ opens_on: string | null; closes_on: string | null }[]>(session, "list_intakes"), toInputValue(new Date()).slice(0, 10));

  return (
    <StaffFrame session={session} roles={roles} current="/staff/setup/forms" title={title}>
      <PageHeader title={title} sub={ftext(lang, "listSub")} hideTitleOnPhone />
      <Notice error={q.error ? errorText(q.error, lang) : null} />
      {open ? null : (
        <MarginRow columnClassName="py-1">
          <p className="text-lead">
            <StatusText tone="warn">{ftext(lang, "closed")}</StatusText>
          </p>
          <a href="/staff/setup#intakes" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{ftext(lang, "closedLink")}</a>
        </MarginRow>
      )}
      {programmes.length === 0 ? (
        <MarginRow columnClassName="py-2">
          <p className="text-lead text-mut">{ftext(lang, "noProgrammes")}</p>
          <a href="/staff/setup?edit=new#edit" className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4">{ftext(lang, "addProgramme")}</a>
        </MarginRow>
      ) : (
        <ul>
          {programmes.map((p) => (
            <li key={p.programme_id}>
              <MarginRow columnClassName="border-t border-rule py-2">
                <p className="text-lead font-semibold break-words">{p.name[lang]}</p>
                <p className="text-small text-mut">{formStatus(lang, Boolean(p.draft), p.published ? { version: p.published.version, at: p.published.published_at } : null)}</p>
                <Button variant="quiet" asChild>
                  <a href={`/staff/setup/forms/${p.programme_id}`} aria-label={`${ftext(lang, "openForm")}: ${p.name[lang]}`}>
                    {ftext(lang, "openForm")}
                  </a>
                </Button>
              </MarginRow>
            </li>
          ))}
        </ul>
      )}
    </StaffFrame>
  );
}
