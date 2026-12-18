import { navByRole } from "@newage/core/nav";
import { aalOf, api, requireSession } from "../../lib/session-server";
import { LogOut } from "../../lib/ui";

export const dynamic = "force-dynamic";

type Who = { kind: string; aal: string; roles?: string[] };

export default async function StaffHome() {
  const session = await requireSession("staff");
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const canManageUsers = roles.some((r) => navByRole[r]?.items.some((i) => i.id === "users_roles"));
  return (
    <main>
      <h1>Staff</h1>
      {who.kind !== "staff" ? <p role="status">This account has no staff access yet. Ask your administrator.</p> : (
        <>
          <p>Your roles: {roles.length ? roles.join(", ") : "none yet"}.</p>
          {aalOf(session) !== "aal2" ? <p role="status">Your authenticator step is not finished, so some details are hidden. <a href="/staff/mfa">Finish it</a>.</p> : null}
          {canManageUsers ? <p><a href="/staff/users">Users and Roles</a></p> : null}
        </>
      )}
      <LogOut />
    </main>
  );
}
