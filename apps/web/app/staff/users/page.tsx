import { ApiError } from "@newage/core/auth";
import { navByRole } from "@newage/core/nav";
import { api, requireSession } from "../../../lib/session-server";
import { USER_DONE_MESSAGES } from "../../../lib/messages";
import { USER_ACTION_MESSAGES } from "../../../lib/user-actions";
import { Button, Field, LogOut, Notice, tap } from "../../../lib/ui";

export const dynamic = "force-dynamic";

type Staff = { id: string; name: string; work_email: string; status: string; roles: { membership_id: string; role: string; valid_to: string | null }[]; mfa_enrolled: boolean; deleted_at: string | null };
type Grant = { id: string; target_email: string; target_name: string | null; role_code: string; second_approval_required: boolean; requested_by: string; status: string };
type Who = { kind: string; aal: string };

const STAFF_ROLES = Object.keys(navByRole).filter((c) => c !== "APL" && c !== "GRD");

function One({ action, label, fields }: { action: string; label: string; fields: Record<string, string> }) {
  return (
    <form method="post" action="/staff/users/action" style={{ display: "inline" }}>
      <input type="hidden" name="action" value={action} />
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <button type="submit" style={tap}>{label}</button>
    </form>
  );
}

export default async function Users({ searchParams }: { searchParams: Promise<{ error?: string; done?: string }> }) {
  const q = await searchParams;
  const session = await requireSession("staff");
  const who = await api<Who>(session, "whoami");
  const full = who.aal === "aal2";
  let loaded;
  try {
    loaded = await Promise.all([
      api<Staff[]>(session, "list_staff"),
      api<{ active: number; without_mfa: number }>(session, "staff_mfa_summary"),
      api<Grant[]>(session, "list_membership_grants"),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.code === "42501") return <main><h1>Users and Roles</h1><Notice>Your roles do not include this page.</Notice><p><a href="/staff">Back</a></p></main>;
    throw e;
  }
  const [staff, summary, grants] = loaded;
  const open = grants.filter((g) => g.status === "pending" || g.status === "approved");
  const message = (q.error && USER_ACTION_MESSAGES[q.error]) || (q.done && USER_DONE_MESSAGES[q.done]) || (q.error ? USER_ACTION_MESSAGES.failed : null);
  return (
    <main>
      <h1>Users and Roles</h1>
      {message ? <Notice>{message}</Notice> : null}
      {!full ? <Notice>Your authenticator step is not finished. Email addresses are partly hidden and changes are off. <a href="/staff/mfa">Finish it</a>.</Notice> : null}
      <p>{summary.active} active staff, {summary.without_mfa} without an authenticator.</p>

      <h2>Staff</h2>
      <table>
        <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Status</th><th scope="col">Roles</th><th scope="col">Authenticator</th>{full ? <th scope="col">Actions</th> : null}</tr></thead>
        <tbody>
          {staff.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td>
              <td>{s.work_email}</td>
              <td>{s.deleted_at ? "removed" : s.status}</td>
              <td>
                {s.roles.length === 0 ? "none" : s.roles.map((r) => (
                  <span key={r.membership_id}>{r.role} {full ? <One action="revoke" label={`End ${r.role} for ${s.name}`} fields={{ membership_id: r.membership_id }} /> : null} </span>
                ))}
              </td>
              <td>{s.mfa_enrolled ? "yes" : "no"}</td>
              {full ? <td>{s.id !== session.sub && !s.deleted_at ? <One action="offboard" label={`Close access for ${s.name}`} fields={{ staff_user_id: s.id }} /> : null}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Open requests</h2>
      {open.length === 0 ? <p>None.</p> : (
        <ul>
          {open.map((g) => (
            <li key={g.id}>
              {g.target_name ?? g.target_email} ({g.target_email}), {g.role_code}, {g.status}{g.second_approval_required ? ", needs a second approver" : ""}
              {full && g.status === "pending" && g.requested_by !== session.sub ? <> <One action="approve" label="Approve" fields={{ grant_id: g.id }} /> <One action="reject" label="Reject" fields={{ grant_id: g.id }} /></> : null}
            </li>
          ))}
        </ul>
      )}

      {full ? (
        <>
          <h2>Invite someone</h2>
          <form method="post" action="/staff/users/action">
            <input type="hidden" name="action" value="invite" />
            <Field id="email" label="College email address" type="email" required />
            <Field id="name" label="Name" required />
            <p><label htmlFor="role">Role</label><br /><select id="role" name="role" style={tap}>{STAFF_ROLES.map((c) => <option key={c} value={c}>{c}</option>)}</select></p>
            <Button>Invite</Button>
          </form>
          <h2>Add a role to someone</h2>
          <form method="post" action="/staff/users/action">
            <input type="hidden" name="action" value="grant" />
            <p><label htmlFor="staff_user_id">Person</label><br /><select id="staff_user_id" name="staff_user_id" style={tap}>{staff.filter((s) => !s.deleted_at && s.id !== session.sub).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></p>
            <p><label htmlFor="grant_role">Role</label><br /><select id="grant_role" name="role" style={tap}>{STAFF_ROLES.map((c) => <option key={c} value={c}>{c}</option>)}</select></p>
            <Button>Request</Button>
          </form>
        </>
      ) : null}
      <p><a href="/staff">Back</a></p>
      <LogOut />
    </main>
  );
}
