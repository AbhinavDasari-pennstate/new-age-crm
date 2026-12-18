import { MarginRow, PageHeader } from "../../components/ui/margin";
import { Button } from "../../components/ui/button";
import { StatusText } from "../../components/ui/status-text";
import { LogOut } from "../../lib/portal";
import { aalOf, api, requireSession } from "../../lib/session-server";
import { canManageUsers, StaffFrame } from "../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; aal: string; roles?: string[] };

export default async function StaffHome() {
  const session = await requireSession("staff");
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  return (
    <StaffFrame session={session} roles={roles} current="/staff" title="Staff">
      <PageHeader title="Staff" sub={who.kind === "staff" ? `Your roles: ${roles.length ? roles.join(", ") : "none yet"}.` : undefined} hideTitleOnPhone />
      <MarginRow columnClassName="pt-2">
        {who.kind !== "staff" ? (
          <p role="status" className="text-lead">
            <StatusText tone="warn">This account has no staff access yet. Ask your administrator.</StatusText>
          </p>
        ) : null}
        {who.kind === "staff" && aalOf(session) !== "aal2" ? (
          <p role="status" className="text-lead">
            <StatusText tone="warn">Your authenticator step is not finished, so some details are hidden.</StatusText>
          </p>
        ) : null}
        {who.kind === "staff" && aalOf(session) !== "aal2" ? (
          <p>
            <Button variant="quiet" asChild>
              <a href="/staff/mfa">Finish the authenticator step</a>
            </Button>
          </p>
        ) : null}
        {canManageUsers(roles) ? (
          <p className="mt-3">
            <Button variant="primary" asChild>
              <a href="/staff/users">Users and Roles</a>
            </Button>
          </p>
        ) : null}
        <div className="mt-6">
          <LogOut />
        </div>
      </MarginRow>
    </StaffFrame>
  );
}
