import { decodeClaims, type SessionData } from "@newage/core/auth";
import { navByRole, roleNames } from "@newage/core/nav";
import type { ReactNode } from "react";
import { LanguageToggle } from "../components/ui/language-toggle";
import { MarginRow } from "../components/ui/margin";
import type { NavGroup } from "../components/shell/staff-nav";
import { StaffShell, staffShellLabels, type StaffShellLabels } from "../components/shell/staff-shell";
import { trackStaffView } from "./analytics";
import type { Lang } from "./messages";
import { LogOut } from "./portal";

// Which of the pages built so far this person's roles open (the generated nav lists every page by role).
export const canManageUsers = (roles: string[]): boolean => roles.some((r) => navByRole[r]?.items.some((i) => i.id === "users_roles"));

// What a role is called on screen: the name rbac.yaml gives it. The code stays the value a form sends.
export const roleName = (code: string): string => roleNames[code] ?? code;

// Programmes and Intakes: the roles whose nav lists the Setup home.
export const canSetup = (roles: string[]): boolean => roles.some((r) => navByRole[r]?.items.some((i) => i.id === "setup_home"));

// The language of a staff screen: the one the person picked (the session keeps it), else English.
export const staffLang = (session: SessionData): Lang => session.lang ?? "en";

const SHELL_HI: StaffShellLabels = {
  brand: "New Age",
  skip: "सीधे मुख्य हिस्से पर जाएँ",
  mainNav: "मुख्य मेन्यू",
  bottomNav: "अनुभाग",
  search: "खोजें",
  searchPlaceholder: "लीड, फ़ोन या आवेदन खोजें",
  ask: "New Age से पूछें",
};

const FRAME: Record<Lang, { shell: StaffShellLabels; home: string; staffHome: string; setup: string; users: string; programmes: string; programmesShort: string; noRole: string; language: string; signOut: string }> = {
  en: { shell: staffShellLabels, home: "Home", staffHome: "Staff home", setup: "Setup", users: "Users and Roles", programmes: "Programmes and Intakes", programmesShort: "Programmes", noRole: "No role yet", language: "Language", signOut: "Sign out on this device" },
  hi: { shell: SHELL_HI, home: "होम", staffHome: "स्टाफ़ होम", setup: "सेटअप", users: "उपयोगकर्ता और भूमिकाएँ", programmes: "कार्यक्रम और सत्र", programmesShort: "कार्यक्रम", noRole: "अभी कोई भूमिका नहीं", language: "भाषा", signOut: "इस डिवाइस पर साइन आउट करें" },
};

export const frameText = (lang: Lang) => FRAME[lang];

// The two language links. They always write the language, so a Hindi session can go back to English.
const toggle = (path: string, lang: Lang, label: string, className?: string) => (
  <LanguageToggle
    label={label}
    current={lang}
    className={className}
    options={[
      { code: "en", label: "English", href: `${path}?lang=en` },
      { code: "hi", label: "हिन्दी", href: `${path}?lang=hi` },
    ]}
  />
);
export const languageToggle = toggle;

// The staff shell with the pages that exist today. More pages join the nav as their milestones land.
export function StaffFrame({ session, roles, current, title, wide, children }: { session: SessionData; roles: string[]; current: "/staff" | "/staff/users" | "/staff/setup"; title: string; wide?: boolean; children: ReactNode }) {
  const lang = staffLang(session);
  const t = FRAME[lang];
  const claims = decodeClaims(session.accessToken);
  const email = claims.email ?? "";
  trackStaffView(claims.sub, current);
  const name = email.split("@")[0] || "Staff";
  const manage = canManageUsers(roles);
  const setupItems = [
    ...(canSetup(roles) ? [{ label: t.programmes, href: "/staff/setup", icon: "doc" as const }] : []),
    ...(manage ? [{ label: t.users, href: "/staff/users", icon: "user" as const }] : []),
  ];
  const groups: NavGroup[] = [
    { label: t.home, items: [{ label: t.staffHome, href: "/staff", icon: "home" }] },
    ...(setupItems.length > 0 ? [{ label: t.setup, items: setupItems }] : []),
  ];
  return (
    <StaffShell
      lang={lang}
      labels={t.shell}
      groups={groups}
      currentHref={current}
      user={{ name, initials: name.slice(0, 2).toUpperCase(), role: roles.map(roleName).join(", ") || t.noRole }}
      title={title}
      wide={wide}
      searchAction="/staff"
      actions={toggle(current, lang, t.language)}
      // A bottom tab is a third of a phone wide, so the long Setup name gets a short one there.
      bottomNav={groups.flatMap((g) => g.items).map((i) => ({ ...i, label: i.href === "/staff/setup" ? t.programmesShort : i.label, current: i.href === current }))}
    >
      {children}
      <MarginRow columnClassName="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3">
        <LogOut lang={lang} />
        {toggle(current, lang, t.language, "md:hidden")}
      </MarginRow>
    </StaffShell>
  );
}
