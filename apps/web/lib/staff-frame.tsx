import { decodeClaims, type SessionData } from "@newage/core/auth";
import { navByRole } from "@newage/core/nav";
import type { ReactNode } from "react";
import type { NavGroup } from "../components/shell/staff-nav";
import { StaffShell } from "../components/shell/staff-shell";

// Which of the pages built so far this person's roles open (the generated nav lists every page by role).
export const canManageUsers = (roles: string[]): boolean => roles.some((r) => navByRole[r]?.items.some((i) => i.id === "users_roles"));

// The staff shell with the pages that exist today. More pages join the nav as their milestones land.
export function StaffFrame({ session, roles, current, title, wide, children }: { session: SessionData; roles: string[]; current: "/staff" | "/staff/users"; title: string; wide?: boolean; children: ReactNode }) {
  const email = decodeClaims(session.accessToken).email ?? "";
  const name = email.split("@")[0] || "Staff";
  const manage = canManageUsers(roles);
  const groups: NavGroup[] = [
    { label: "Home", items: [{ label: "Staff home", href: "/staff", icon: "home" }] },
    ...(manage ? [{ label: "Setup", items: [{ label: "Users and Roles", href: "/staff/users", icon: "user" as const }] }] : []),
  ];
  return (
    <StaffShell
      groups={groups}
      currentHref={current}
      user={{ name, initials: name.slice(0, 2).toUpperCase(), role: roles.join(", ") || "No role yet" }}
      title={title}
      wide={wide}
      searchAction="/staff"
      bottomNav={groups.flatMap((g) => g.items).map((i) => ({ ...i, current: i.href === current }))}
    >
      {children}
    </StaffShell>
  );
}
