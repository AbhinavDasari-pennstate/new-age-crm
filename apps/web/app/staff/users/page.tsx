import { ApiError } from "@newage/core/auth";
import { navByRole } from "@newage/core/nav";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { USER_DONE_MESSAGES } from "../../../lib/messages";
import { LogOut } from "../../../lib/portal";
import { SelectField } from "../../../lib/select-field";
import { api, requireSession } from "../../../lib/session-server";
import { StaffFrame } from "../../../lib/staff-frame";
import { USER_ACTION_MESSAGES } from "../../../lib/user-actions";

export const dynamic = "force-dynamic";

type Staff = { id: string; name: string; work_email: string; status: string; roles: { membership_id: string; role: string; valid_to: string | null }[]; mfa_enrolled: boolean; deleted_at: string | null };
type Grant = { id: string; target_email: string; target_name: string | null; role_code: string; second_approval_required: boolean; requested_by: string; status: string };
type Who = { kind: string; aal: string; roles?: string[] };

const STAFF_ROLES = Object.keys(navByRole).filter((c) => c !== "APL" && c !== "GRD");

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

export default async function Users({ searchParams }: { searchParams: Promise<{ error?: string; done?: string }> }) {
  const q = await searchParams;
  const session = await requireSession("staff");
  const who = await api<Who>(session, "whoami");
  const roles = who.roles ?? [];
  const full = who.aal === "aal2";
  let loaded;
  try {
    loaded = await Promise.all([
      api<Staff[]>(session, "list_staff"),
      api<{ active: number; without_mfa: number }>(session, "staff_mfa_summary"),
      api<Grant[]>(session, "list_membership_grants"),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.code === "42501") {
      return (
        <StaffFrame session={session} roles={roles} current="/staff/users" title="Users and Roles">
          <PageHeader title="Users and Roles" hideTitleOnPhone />
          <MarginRow columnClassName="pt-2">
            <p role="status" className="text-lead">
              <StatusText tone="warn">Your roles do not include this page.</StatusText>
            </p>
          </MarginRow>
        </StaffFrame>
      );
    }
    throw e;
  }
  const [staff, summary, grants] = loaded;
  const open = grants.filter((g) => g.status === "pending" || g.status === "approved");
  const done = q.done ? USER_DONE_MESSAGES[q.done] : null;
  const error = q.error ? (USER_ACTION_MESSAGES[q.error] ?? USER_ACTION_MESSAGES.failed) : null;
  return (
    <StaffFrame session={session} roles={roles} current="/staff/users" title="Users and Roles" wide>
      <PageHeader title="Users and Roles" sub={`${summary.active} active staff, ${summary.without_mfa} without an authenticator.`} hideTitleOnPhone />
      {error || done || !full ? (
        <MarginRow columnClassName="pt-1">
          {error || done ? (
            <p role="status" className="text-lead">
              <StatusText tone={error ? "hot" : "ok"}>{error ?? done}</StatusText>
            </p>
          ) : null}
          {!full ? (
            <p role="status" className="text-lead">
              <StatusText tone="warn">Your authenticator step is not finished. Email addresses are partly hidden and changes are off.</StatusText>
            </p>
          ) : null}
          {!full ? (
            <p>
              <Button variant="quiet" asChild>
                <a href="/staff/mfa">Finish the authenticator step</a>
              </Button>
            </p>
          ) : null}
        </MarginRow>
      ) : null}

      <MarginHeading count={staff.length}>Staff</MarginHeading>
      <ul>
        {staff.map((s) => (
          <li key={s.id}>
            <MarginRow margin={<MarginNote strong={s.mfa_enrolled ? "Authenticator on" : "No authenticator"} />} marginClassName="pt-[9px]" columnClassName="border-t border-rule py-2">
              <p className="text-lead font-semibold">{s.name}</p>
              <p className="text-small text-mut">
                {s.work_email}
                {s.deleted_at ? ", removed" : s.status === "active" ? "" : `, ${s.status}`}
              </p>
              <p className="text-small">
                {s.roles.length === 0
                  ? "No role"
                  : s.roles.map((r) => (
                      <span key={r.membership_id} className="mr-2 inline-block">
                        <b className="font-semibold">{r.role}</b>
                        {full ? <One action="revoke" label={`End ${r.role} for ${s.name}`} text="End" fields={{ membership_id: r.membership_id }} /> : null}
                      </span>
                    ))}
              </p>
              {full && s.id !== session.sub && !s.deleted_at ? <One action="offboard" label={`Close access for ${s.name}`} text="Close access" fields={{ staff_user_id: s.id }} /> : null}
            </MarginRow>
          </li>
        ))}
      </ul>

      <MarginHeading count={open.length}>Open requests</MarginHeading>
      {open.length === 0 ? (
        <MarginRow columnClassName="py-2">
          <p className="text-lead text-mut">None.</p>
        </MarginRow>
      ) : (
        <ul>
          {open.map((g) => (
            <li key={g.id}>
              <MarginRow margin={<MarginNote strong={g.status} />} marginClassName="pt-[9px]" columnClassName="border-t border-rule py-2">
                <p className="text-lead font-semibold">
                  {g.target_name ?? g.target_email}: {g.role_code}
                </p>
                <p className="text-small text-mut">
                  {g.target_email}
                  {g.second_approval_required ? ", needs a second approver" : ""}
                </p>
                {full && g.status === "pending" && g.requested_by !== session.sub ? (
                  <>
                    <One action="approve" label={`Approve ${g.role_code} for ${g.target_name ?? g.target_email}`} text="Approve" fields={{ grant_id: g.id }} />{" "}
                    <One action="reject" label={`Reject ${g.role_code} for ${g.target_name ?? g.target_email}`} text="Reject" fields={{ grant_id: g.id }} />
                  </>
                ) : null}
              </MarginRow>
            </li>
          ))}
        </ul>
      )}

      {full ? (
        <>
          <MarginHeading>Invite someone</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <form method="post" action="/staff/users/action" className="flex max-w-[420px] flex-col gap-3.5">
              <input type="hidden" name="action" value="invite" />
              <Input type="email" name="email" label="College email address" autoComplete="off" required />
              <Input name="name" label="Name" autoComplete="off" required />
              <SelectField name="role" label="Role">
                {STAFF_ROLES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </SelectField>
              <Button variant="primary" type="submit">
                Invite
              </Button>
            </form>
          </MarginRow>
          <MarginHeading>Add a role to someone</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <form method="post" action="/staff/users/action" className="flex max-w-[420px] flex-col gap-3.5">
              <input type="hidden" name="action" value="grant" />
              <SelectField name="staff_user_id" label="Person">
                {staff
                  .filter((s) => !s.deleted_at && s.id !== session.sub)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </SelectField>
              <SelectField name="role" label="Role to add">
                {STAFF_ROLES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </SelectField>
              <Button variant="primary" type="submit">
                Request
              </Button>
            </form>
          </MarginRow>
        </>
      ) : null}
      <MarginRow columnClassName="pt-3">
        <LogOut />
      </MarginRow>
    </StaffFrame>
  );
}
