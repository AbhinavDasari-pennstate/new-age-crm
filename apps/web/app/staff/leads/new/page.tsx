import { isAdultOn, parentStartLink } from "@newage/core/leads";
import { Button } from "../../../../components/ui/button";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextBox } from "../../../../components/leads/field";
import { MarginRow, PageHeader } from "../../../../components/ui/margin";
import { baseConfig } from "../../../../lib/config";
import { listProgrammes } from "../../../../lib/leads-api";
import { copy, errorNotice } from "../../../../lib/leads-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Add a lead, date of birth first (blueprint 7.0). Under 18, or no date, nothing is stored and the page gives the parent-start link.
export default async function NewLead({ searchParams }: { searchParams: Promise<{ dob?: string; minor?: string; programme?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = copy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const programme = q.programme && UUID.test(q.programme) ? q.programme : null;
  const dob = q.dob && DAY.test(q.dob) ? q.dob : null;
  const minor = q.minor === "1" || (dob !== null && !isAdultOn(dob, new Date()));

  if (minor) {
    return (
      <StaffFrame session={session} roles={roles} current="/staff/leads" title={c("minorTitle")}>
        <PageHeader title={c("minorTitle")} sub={c("minorBody")} hideTitleOnPhone />
        <MarginRow columnClassName="pt-4">
          <p className="mb-1 text-small font-semibold">{c("minorLink")}</p>
          <p role="status" data-testid="parent-link" className="break-all rounded-na border border-line bg-paper px-3 py-3 text-body">{parentStartLink(baseConfig().appUrl, programme)}</p>
          <p className="pt-4">
            <Button variant="primary" asChild>
              <a href="/staff/leads/new">{c("minorAnother")}</a>
            </Button>
          </p>
        </MarginRow>
      </StaffFrame>
    );
  }

  if (!dob) {
    return (
      <StaffFrame session={session} roles={roles} current="/staff/leads" title={c("newTitle")}>
        <PageHeader title={c("newTitle")} sub={c("dobFirst")} hideTitleOnPhone />
        <Notice error={errorNotice(q.error, lang)} />
        <MarginRow columnClassName="pt-4">
          <form method="get" action="/staff/leads/new" className="grid max-w-md gap-4">
            <p className="text-lead text-mut">{c("dobLead")}</p>
            <TextBox label={c("dob")} hint={c("dobHint")} name="dob" type="date" required max={new Date().toISOString().slice(0, 10)} />
            <div>
              <Button type="submit" variant="primary">{c("continue")}</Button>
            </div>
          </form>
        </MarginRow>
      </StaffFrame>
    );
  }

  const programmes = await listProgrammes(session);
  return (
    <StaffFrame session={session} roles={roles} current="/staff/leads" title={c("newTitle")}>
      <PageHeader title={c("newTitle")} hideTitleOnPhone />
      <Notice error={errorNotice(q.error, lang)} />
      <MarginRow columnClassName="pt-4">
        <form method="post" action="/staff/leads/action" className="grid max-w-2xl gap-4 sm:grid-cols-2">
          <input type="hidden" name="intent" value="create" />
          <input type="hidden" name="dob" value={dob} />
          <TextBox label={c("firstName")} name="first_name" required maxLength={80} autoComplete="off" />
          <TextBox label={c("lastName")} name="last_name" maxLength={80} autoComplete="off" />
          <TextBox label={c("phone")} hint={c("phoneHint")} name="phone" type="tel" inputMode="numeric" autoComplete="off" />
          <TextBox label={c("email")} name="email" type="email" autoComplete="off" />
          <TextBox label={c("stateField")} name="state" maxLength={60} />
          <TextBox label={c("cityField")} name="city" maxLength={60} />
          <Pick label={c("programmeField")} name="programme" defaultValue={programme ?? ""}>
            <option value="">{c("none")}</option>
            {programmes.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Pick>
          <Pick label={c("sourceField")} name="source" defaultValue="walk-in">
            <option value="walk-in">{c("srcWalkIn")}</option>
            <option value="call">{c("srcCall")}</option>
            <option value="referral">{c("srcReferral")}</option>
            <option value="event">{c("srcEvent")}</option>
            <option value="other">{c("srcOther")}</option>
          </Pick>
          <label className="flex min-h-11 items-center gap-2 text-body sm:col-span-2">
            <input type="checkbox" name="assign" value="1" defaultChecked className="size-5" />
            {c("assignByRules")}
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" variant="primary">{c("saveLead")}</Button>
          </div>
        </form>
      </MarginRow>
    </StaffFrame>
  );
}
