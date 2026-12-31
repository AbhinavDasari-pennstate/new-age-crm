import { ApiError } from "@newage/core/auth";
import { navByRole } from "@newage/core/nav";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { columnCell, MarginHeading, MarginNote, MarginRow, marginGrid, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { fmtCount } from "../../../lib/count";
import { userActionError, userDone, type Lang } from "../../../lib/messages";
import { SelectField } from "../../../lib/select-field";
import { api, requireSession } from "../../../lib/session-server";
import { roleName, StaffFrame, staffLang } from "../../../lib/staff-frame";
import { PROGRAMME_ROLES } from "../../../lib/user-actions";
import { ProgrammeRequired } from "./programme-required";

export const dynamic = "force-dynamic";

type Staff = { id: string; name: string; work_email: string; status: string; roles: { membership_id: string; role: string; valid_to: string | null; programmes?: Named[] }[]; mfa_enrolled: boolean; deleted_at: string | null };
type Grant = { id: string; target_email: string; target_name: string | null; role_code: string; second_approval_required: boolean; requested_by: string; status: string; programmes?: Named[] };
type Named = { id: string; name: string };
type Programme = { id: string; name: string; name_hi: string | null };
type Who = { kind: string; aal: string; roles?: string[] };

const STAFF_ROLES = Object.keys(navByRole).filter((c) => !["APL", "GRD"].includes(c));

const COPY = {
  en: {
    title: "Users and Roles",
    sub: (active: string, without: string) => `${active} active staff, ${without} without an authenticator.`,
    notYours: "Your roles do not include this page.",
    unfinished: "Your authenticator step is not finished. Email addresses are partly hidden and changes are off.",
    finish: "Finish the authenticator step",
    staff: "Staff",
    authOn: "Authenticator on",
    authOff: "No authenticator",
    removed: ", removed",
    status: { invited: "invited", suspended: "suspended", left: "left" } as Record<string, string>,
    noRole: "No role",
    end: "End",
    endFor: (role: string, name: string) => `End ${role} for ${name}`,
    close: "Close access",
    closeFor: (name: string) => `Close access for ${name}`,
    open: "Open requests",
    none: "None.",
    request: { pending: "Pending", approved: "Approved" } as Record<string, string>,
    second: ", needs a second approver",
    approve: "Approve",
    reject: "Reject",
    approveFor: (role: string, who: string) => `Approve ${role} for ${who}`,
    rejectFor: (role: string, who: string) => `Reject ${role} for ${who}`,
    inviteTitle: "Invite someone",
    email: "College email address",
    name: "Name",
    role: "Role",
    chooseRole: "Choose a role",
    invite: "Invite",
    addTitle: "Add a role to someone",
    person: "Person",
    choosePerson: "Choose a person",
    roleToAdd: "Role to add",
    send: "Request",
    programmes: "Programmes",
    programmesHint: (roles: string) => `Only for ${roles}. Choose at least one.`,
    or: " and ",
    noProgrammes: "No programmes yet. Add one in Setup first.",
  },
  hi: {
    title: "उपयोगकर्ता और भूमिकाएँ",
    sub: (active: string, without: string) => `${active} सक्रिय स्टाफ़, ${without} बिना ऑथेंटिकेटर के।`,
    notYours: "आपकी भूमिकाओं में यह पेज शामिल नहीं है।",
    unfinished: "आपका ऑथेंटिकेटर सेट नहीं हुआ है। ईमेल पते आंशिक रूप से छिपे हैं और बदलाव बंद हैं।",
    finish: "ऑथेंटिकेटर सेट करें",
    staff: "स्टाफ़",
    authOn: "ऑथेंटिकेटर चालू",
    authOff: "ऑथेंटिकेटर नहीं",
    removed: ", हटाया गया",
    status: { invited: "आमंत्रित", suspended: "निलंबित", left: "छोड़ चुके" } as Record<string, string>,
    noRole: "कोई भूमिका नहीं",
    end: "समाप्त करें",
    endFor: (role: string, name: string) => `${name} के लिए ${role} समाप्त करें`,
    close: "पहुँच बंद करें",
    closeFor: (name: string) => `${name} की पहुँच बंद करें`,
    open: "खुले अनुरोध",
    none: "कोई नहीं।",
    request: { pending: "लंबित", approved: "मंज़ूर" } as Record<string, string>,
    second: ", दूसरे मंज़ूरकर्ता की ज़रूरत है",
    approve: "मंज़ूर करें",
    reject: "अस्वीकार करें",
    approveFor: (role: string, who: string) => `${who} के लिए ${role} मंज़ूर करें`,
    rejectFor: (role: string, who: string) => `${who} के लिए ${role} अस्वीकार करें`,
    inviteTitle: "किसी को आमंत्रित करें",
    email: "कॉलेज का ईमेल पता",
    name: "नाम",
    role: "भूमिका",
    chooseRole: "भूमिका चुनें",
    invite: "आमंत्रित करें",
    addTitle: "किसी को भूमिका दें",
    person: "व्यक्ति",
    choosePerson: "व्यक्ति चुनें",
    roleToAdd: "जोड़ने वाली भूमिका",
    send: "अनुरोध करें",
    programmes: "कार्यक्रम",
    programmesHint: (roles: string) => `सिर्फ़ ${roles} के लिए। कम से कम एक चुनें।`,
    or: " और ",
    noProgrammes: "अभी कोई कार्यक्रम नहीं है। पहले सेटअप में जोड़ें।",
  },
} satisfies Record<Lang, unknown>;

function One({ action, label, text, fields }: { action: string; label: string; text: string; fields: Record<string, string> }) {
  return (
    <form method="post" action="/staff/users/action" className="inline">
      <input type="hidden" name="action" value={action} />
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Button variant="quiet" type="submit" aria-label={label}>
        {text}
      </Button>
    </form>
  );
}

// The programmes of a scrutiny or merit role. Always in the page, so it works without JavaScript; globals.css shows it
// once such a role is chosen.
function ProgrammeChoice({ id, programmes, lang, error }: { id: string; programmes: Programme[]; lang: Lang; error: string | null }) {
  const c = COPY[lang];
  return (
    <fieldset className="role-programmes" aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}>
      <legend className="mb-1 text-lead font-semibold">{c.programmes}</legend>
      <p id={`${id}-hint`} className="text-small text-mut">
        {c.programmesHint(PROGRAMME_ROLES.map((r) => roleName(r, lang)).join(c.or))}
      </p>
      {programmes.length === 0 ? <p className="mt-1 text-body">{c.noProgrammes}</p> : null}
      {programmes.map((p) => (
        <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-3 text-body">
          <input type="checkbox" name="programme" value={p.id} className="size-5 flex-none accent-[var(--na-pri)]" />
          <span className="min-w-0 break-words">{(lang === "hi" && p.name_hi) || p.name}</span>
        </label>
      ))}
      <ProgrammeRequired roles={PROGRAMME_ROLES} message={userActionError("programmes", lang) ?? ""} />
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-small font-semibold text-hot">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

// A form that sits beside another from the desk width up. The heading is the same as a MarginHeading's.
function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="pt-3.5 pb-[7px] font-serif text-section font-semibold text-pri">{title}</h2>
      {children}
    </section>
  );
}

const RoleOptions = ({ placeholder, lang }: { placeholder: string; lang: Lang }) => (
  <>
    <option value="" disabled>
      {placeholder}
    </option>
    {STAFF_ROLES.map((code) => (
      <option key={code} value={code}>
        {roleName(code, lang)}
      </option>
    ))}
  </>
);

export default async function Users({ searchParams }: { searchParams: Promise<{ error?: string; done?: string; on?: string; role?: string }> }) {
  const q = await searchParams;
  const session = await requireSession("staff");
  const lang = staffLang(session);
  const c = COPY[lang];
  const who = await api<Who>(session, "whoami");
  const roles = who.roles ?? [];
  const full = who.aal === "aal2";
  let loaded;
  try {
    loaded = await Promise.all([
      api<Staff[]>(session, "list_staff"),
      api<{ active: number; without_mfa: number }>(session, "staff_mfa_summary"),
      api<Grant[]>(session, "list_membership_grants"),
      api<Programme[]>(session, "list_programmes"),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.code === "42501") {
      return (
        <StaffFrame session={session} roles={roles} current="/staff/users" title={c.title}>
          <PageHeader title={c.title} hideTitleOnPhone />
          <MarginRow columnClassName="pt-2">
            <p role="status" className="text-lead">
              <StatusText tone="warn">{c.notYours}</StatusText>
            </p>
          </MarginRow>
        </StaffFrame>
      );
    }
    throw e;
  }
  const [staff, summary, grants, programmes] = loaded;
  // A form that came back for its programmes keeps its role. Only a role this page offers is read from the address.
  const returned = (form: string) => (q.error === "programmes" && q.on === form && PROGRAMME_ROLES.includes(q.role ?? "") ? q.role! : "");
  const named = (list: Named[] | undefined) => (list ?? []).map((p) => programmes.find((x) => x.id === p.id)).map((p, i) => (p && lang === "hi" && p.name_hi) || list![i]!.name).join(", ");
  const open = grants.filter((g) => g.status === "pending" || g.status === "approved");
  const done = userDone(q.done, lang);
  const error = userActionError(q.error, lang);
  return (
    <StaffFrame session={session} roles={roles} current="/staff/users" title={c.title} wide>
      <PageHeader title={c.title} sub={c.sub(fmtCount(summary.active), fmtCount(summary.without_mfa))} hideTitleOnPhone />
      {error || done || !full ? (
        <MarginRow columnClassName="pt-1">
          {error || done ? (
            <p role="status" className="text-lead">
              <StatusText tone={error ? "hot" : "ok"}>{error ?? done}</StatusText>
            </p>
          ) : null}
          {!full ? (
            <p role="status" className="text-lead">
              <StatusText tone="warn">{c.unfinished}</StatusText>
            </p>
          ) : null}
          {!full ? (
            <p>
              <Button variant="quiet" asChild>
                <a href="/staff/mfa">{c.finish}</a>
              </Button>
            </p>
          ) : null}
        </MarginRow>
      ) : null}

      <MarginHeading count={staff.length}>{c.staff}</MarginHeading>
      <ul>
        {staff.map((s) => (
          <li key={s.id}>
            <MarginRow margin={<span className="hidden md:inline"><MarginNote strong={s.mfa_enrolled ? c.authOn : c.authOff} /></span>} marginClassName="pt-[9px]" columnClassName="border-t border-rule py-2">
              <div className="lg:grid lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_7.5rem] lg:items-start lg:gap-x-8">
                <div>
                  <p className="text-lead font-semibold">{s.name}</p>
                  <p className="text-small text-mut">
                    {s.work_email}
                    {s.deleted_at ? c.removed : s.status === "active" ? "" : `, ${c.status[s.status] ?? s.status}`}
                  </p>
                  <p className="text-small text-mut md:hidden">{s.mfa_enrolled ? c.authOn : c.authOff}</p>
                </div>
                <p className="text-small lg:pt-0.5">
                  {s.roles.length === 0
                    ? c.noRole
                    : s.roles.map((r) => {
                        const held = named(r.programmes);
                        // Two roles of one kind differ only by their programmes, so "End" says them too.
                        const role = held ? `${roleName(r.role, lang)} (${held})` : roleName(r.role, lang);
                        return (
                          <span key={r.membership_id} className={held ? "block" : "mr-3 inline-block"}>
                            <b className="mr-2 font-semibold">{roleName(r.role, lang)}</b>
                            {held ? <span className="mr-2 text-mut">{held}</span> : null}
                            {full ? <One action="revoke" label={c.endFor(role, s.name)} text={c.end} fields={{ membership_id: r.membership_id }} /> : null}
                          </span>
                        );
                      })}
                </p>
                <div className="lg:justify-self-end">
                  {full && s.id !== session.sub && !s.deleted_at ? <One action="offboard" label={c.closeFor(s.name)} text={c.close} fields={{ staff_user_id: s.id }} /> : null}
                </div>
              </div>
            </MarginRow>
          </li>
        ))}
      </ul>

      <MarginHeading count={open.length}>{c.open}</MarginHeading>
      {open.length === 0 ? (
        <MarginRow columnClassName="py-2">
          <p className="text-lead text-mut">{c.none}</p>
        </MarginRow>
      ) : (
        <ul>
          {open.map((g) => {
            const target = g.target_name ?? g.target_email;
            const held = named(g.programmes);
            const role = held ? `${roleName(g.role_code, lang)} (${held})` : roleName(g.role_code, lang);
            return (
              <li key={g.id}>
                <MarginRow margin={<MarginNote strong={c.request[g.status] ?? g.status} />} marginClassName="pt-[9px]" columnClassName="border-t border-rule py-2">
                  <p className="text-lead font-semibold">
                    {target}: {role}
                  </p>
                  <p className="text-small text-mut">
                    {g.target_email}
                    {g.second_approval_required ? c.second : ""}
                  </p>
                  {full && g.status === "pending" && g.requested_by !== session.sub ? (
                    <>
                      <One action="approve" label={c.approveFor(role, target)} text={c.approve} fields={{ grant_id: g.id }} />{" "}
                      <One action="reject" label={c.rejectFor(role, target)} text={c.reject} fields={{ grant_id: g.id }} />
                    </>
                  ) : null}
                </MarginRow>
              </li>
            );
          })}
        </ul>
      )}

      {full ? (
        <div className={`${marginGrid} items-start`}>
          <div aria-hidden="true" className="mx-2 mt-[26px] border-t border-[#ffffff55] md:mx-3.5" />
          <div className={`${columnCell} pb-3 lg:grid lg:grid-cols-2 lg:gap-x-10`}>
            <Block title={c.inviteTitle}>
              <form method="post" action="/staff/users/action" className="flex max-w-[420px] flex-col gap-3.5">
                <input type="hidden" name="action" value="invite" />
                <Input type="email" name="email" label={c.email} autoComplete="off" required />
                <Input name="name" label={c.name} autoComplete="off" required />
                <SelectField name="role" label={c.role} required defaultValue={returned("invite")}>
                  <RoleOptions placeholder={c.chooseRole} lang={lang} />
                </SelectField>
                <ProgrammeChoice id="invite-programmes" programmes={programmes} lang={lang} error={returned("invite") ? error : null} />
                <Button variant="primary" type="submit">
                  {c.invite}
                </Button>
              </form>
            </Block>
            <Block title={c.addTitle}>
              <form method="post" action="/staff/users/action" className="flex max-w-[420px] flex-col gap-3.5">
                <input type="hidden" name="action" value="grant" />
                <SelectField name="staff_user_id" label={c.person} required defaultValue="">
                  <option value="" disabled>
                    {c.choosePerson}
                  </option>
                  {staff
                    .filter((s) => !s.deleted_at && s.id !== session.sub)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </SelectField>
                <SelectField name="role" label={c.roleToAdd} required defaultValue={returned("grant")}>
                  <RoleOptions placeholder={c.chooseRole} lang={lang} />
                </SelectField>
                <ProgrammeChoice id="grant-programmes" programmes={programmes} lang={lang} error={returned("grant") ? error : null} />
                <Button variant="primary" type="submit">
                  {c.send}
                </Button>
              </form>
            </Block>
          </div>
        </div>
      ) : null}
    </StaffFrame>
  );
}
