import { decodeClaims, type SessionData } from "@newage/core/auth";
import { navByRole, roleNames } from "@newage/core/nav";
import type { ReactNode } from "react";
import { OfflineBanner } from "../components/offline-banner";
import { ReminderOwnerCheck } from "../components/reminder-owner-check";
import { LanguageToggle } from "../components/ui/language-toggle";
import { MarginRow } from "../components/ui/margin";
import type { NavGroup, NavItem } from "../components/shell/staff-nav";
import { StaffShell, staffShellLabels, type StaffShellLabels } from "../components/shell/staff-shell";
import { Button, IconLink } from "../components/ui/button";
import { trackStaffView } from "./analytics";
import { apps } from "./applications-copy";
import { fmtCount } from "./count";
import type { Lang } from "./messages";
import { inboxUnreadCount } from "./inbox-api";
import { ftext } from "./forms-copy";
import { itext } from "./inbox-copy";
import { overdueFollowUps } from "./leads-api";
import { copy, text, type CopyKey } from "./leads-copy";
import { mtext, type MyDayKey } from "./myday-copy";
import { otext } from "./overview-copy";
import { pay } from "./payments-copy";
import { college, LogOut } from "./portal";
import { merit } from "./merit-copy";
import { ptext, type PrivacyKey } from "./privacy-copy";
import type { Summary } from "./scrutiny";
import { st } from "./scrutiny-copy";
import { api } from "./session-server";
import { ctext, type ComplianceKey } from "./compliance-copy";
import { ktext } from "./communications-copy";
import { cmtext } from "./campaigns-copy";

// Which of the pages built so far this person's roles open (the generated nav lists every page by role).
export const canManageUsers = (roles: string[]): boolean => roles.some((r) => navByRole[r]?.items.some((i) => i.id === "users_roles"));

// What a role is called on screen: the name rbac.yaml gives it. The code stays the value a form sends.
const ROLE_HI: Record<string, string> = {
  DIR: "प्रवेश निदेशक",
  LDR: "नेतृत्व दर्शक",
  ADM: "सीआरएम प्रशासक",
  DPO: "डेटा संरक्षण और शिकायत अधिकारी",
  MKM: "मार्केटिंग प्रबंधक",
  MKE: "मार्केटिंग कार्यकारी",
  TL: "काउंसलिंग टीम लीड",
  CNS: "प्रवेश काउंसलर",
  TC: "टेली-कॉलर",
  SCR: "जाँच अधिकारी",
  ACC: "लेखा अधिकारी",
  MOF: "मेरिट और प्रवेश प्रस्ताव अधिकारी",
  APL: "आवेदक",
  GRD: "अभिभावक",
};
export const roleName = (code: string, lang: Lang = "en"): string => (lang === "hi" ? ROLE_HI[code] : undefined) ?? roleNames[code] ?? code;

// Identity checks: the roles whose nav lists them (the ones who record or approve a claim at 18).
export const canCheckIdentity = (roles: string[]): boolean => roles.some((r) => navByRole[r]?.items.some((i) => i.id === "identity_checks"));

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

const FRAME: Record<Lang, { shell: StaffShellLabels; home: string; staffHome: string; setup: string; users: string; programmes: string; claims: string; claimsShort: string; people: string; parentPath: string; documents: string; messages: string; fees: string; noRole: string; language: string; signOut: string }> = {
  en: { shell: staffShellLabels, home: "Home", staffHome: "Staff home", setup: "Setup", users: "Users and Roles", programmes: "Programmes and Intakes", claims: "Identity checks", claimsShort: "Identity", people: "People", parentPath: "Parent-led enquiries", documents: "Documents", messages: "Messages", fees: "Fees", noRole: "No role yet", language: "Language", signOut: "Sign out on this device" },
  hi: { shell: SHELL_HI, home: "होम", staffHome: "स्टाफ़ होम", setup: "सेटअप", users: "उपयोगकर्ता और भूमिकाएँ", programmes: "कार्यक्रम और सत्र", claims: "पहचान की जाँच", claimsShort: "पहचान", people: "लोग", parentPath: "अभिभावक की ओर से पूछताछ", documents: "दस्तावेज़", messages: "संदेश", fees: "फ़ीस", noRole: "अभी कोई भूमिका नहीं", language: "भाषा", signOut: "इस डिवाइस पर साइन आउट करें" },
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

// Pages built so far: the generated nav lists every page by role, and these are the ones with a screen. An item shows when any
// of the person's roles has it (rbac.yaml decides); the database still checks every request.
type Label = (lang: Lang) => string;
const L = (k: CopyKey): Label => (lang) => text(lang, k);
const M = (k: MyDayKey): Label => (lang) => mtext(lang, k);
const I: Label = (lang) => itext(lang, "navInbox");
const PAGES: Record<string, { href: string; icon: NavItem["icon"]; label: Label; short?: Label }> = {
  overview: { href: "/staff/overview", icon: "matrix", label: (lang) => otext(lang, "navOverview") },
  my_day: { href: "/staff/my-day", icon: "calendar", label: M("navMyDay"), short: M("navMyDayShort") },
  leads: { href: "/staff/leads", icon: "user", label: L("navLeads") },
  follow_ups: { href: "/staff/follow-ups", icon: "flag", label: L("navFollowUps") },
  applications: { href: "/staff/applications", icon: "doc", label: (lang) => apps(lang)("title") },
  merit_lists: { href: "/staff/merit", icon: "doc", label: (lang) => merit(lang)("meritTitle"), short: (lang) => merit(lang)("meritShort") },
  seat_matrix: { href: "/staff/seat-matrix", icon: "matrix", label: (lang) => merit(lang)("title"), short: (lang) => merit(lang)("seats") },
  inbox: { href: "/staff/inbox", icon: "inbox", label: I },
  payments: { href: "/staff/payments", icon: "rupee", label: (lang) => pay(lang, "title") },
  communications: { href: "/staff/communications", icon: "chat", label: (lang) => ktext(lang, "title"), short: (lang) => ktext(lang, "navShort") },
  document_scrutiny: { href: "/staff/scrutiny", icon: "doc", label: (lang) => st(lang)("nav"), short: (lang) => st(lang)("navShort") },
  duplicates: { href: "/staff/duplicates", icon: "doc", label: L("navDuplicates") },
  imports: { href: "/staff/imports", icon: "doc", label: M("navImports") },
  application_forms: { href: "/staff/setup/forms", icon: "template", label: (lang) => ftext(lang, "navForms") },
  stages_rules: { href: "/staff/setup/stages", icon: "matrix", label: L("navStages") },
  nba_rules: { href: "/staff/setup/next-best-action", icon: "matrix", label: M("navNba") },
  campaigns: { href: "/staff/campaigns", icon: "flag", label: (lang) => cmtext(lang, "title") },
  templates: { href: "/staff/setup/templates", icon: "template", label: L("navTemplates") },
  users_roles: { href: "/staff/users", icon: "user", label: L("navUsers"), short: L("navUsersShort") },
};

// The privacy pages (R1-M12) carry their own words, in privacy-copy.ts, so the lead screens' copy file does not grow.
const PRIVACY_PAGES: Record<string, { href: string; icon: NavItem["icon"]; label: PrivacyKey; short?: PrivacyKey }> = {
  consent_requests: { href: "/staff/privacy", icon: "flag", label: "navRequests", short: "navRequestsShort" },
  retention_periods: { href: "/staff/privacy/retention", icon: "matrix", label: "navRetention" },
  erasure_approvals: { href: "/staff/privacy/approvals", icon: "doc", label: "navApprovals", short: "navApprovalsShort" },
};

// The Breach Register and the Audit Log (R1-M13) carry their own words too, in compliance-copy.ts.
const COMPLIANCE_PAGES: Record<string, { href: string; icon: NavItem["icon"]; label: ComplianceKey; short?: ComplianceKey }> = {
  breach_register: { href: "/staff/breach", icon: "flag", label: "navBreach", short: "navBreachShort" },
  audit_log: { href: "/staff/audit", icon: "lock", label: "navAudit", short: "navAuditShort" },
};

const hasItem = (roles: string[], id: string): boolean => roles.some((r) => navByRole[r]?.items.some((i) => i.id === id));

/** Roles whose rbac.yaml grants include lead.create: the ones that see the Add lead button. */
export const canOpenStages = (roles: string[]): boolean => hasItem(roles, "stages_rules");
export const canOpenNba = (roles: string[]): boolean => hasItem(roles, "nba_rules");
export const canOpenForms = (roles: string[]): boolean => hasItem(roles, "application_forms");
export const canImport = (roles: string[]): boolean => hasItem(roles, "imports");
export const canOpenTemplates = (roles: string[]): boolean => hasItem(roles, "templates");
export const canOpenApplications = (roles: string[]): boolean => hasItem(roles, "applications");
export const canOpenMyDay = (roles: string[]): boolean => hasItem(roles, "my_day");
export const canOpenOverview = (roles: string[]): boolean => hasItem(roles, "overview");
/** The roles whose home in rbac.yaml is the Overview (the director and the leadership viewer): it is the first button on Staff home. */
export const overviewIsHome = (roles: string[]): boolean => roles.some((r) => navByRole[r]?.home === "overview");

/** The roles whose home is the merit lists, the list of applications, the scrutiny queue or Payments (scrutiny, merit and offers, accounts): Staff home has nothing for them. */
// The page that is home for them, or null when Staff home has something for them.
export const homeFor = (roles: string[]): "/staff/scrutiny" | "/staff/merit" | "/staff/applications" | "/staff/payments" | "/staff/communications" | null =>
  marketingOnly(roles)
    ? "/staff/communications"
    : roles.length === 0 || !roles.every((r) => ["applications", "document_scrutiny", "merit_lists", "payments"].includes(navByRole[r]?.home ?? ""))
      ? null
      : scrutinyFirst(roles) ? "/staff/scrutiny" : meritFirst(roles) ? "/staff/merit" : roles.some((r) => navByRole[r]?.home === "applications") ? "/staff/applications" : "/staff/payments";
/** Only marketing roles: their home is Communications, they find it under Messages, and their phone bar has no Staff home. */
const marketingOnly = (roles: string[]): boolean => roles.length > 0 && roles.every((r) => navByRole[r]?.home === "communications");
/** The merit officer's Merit Lists stand before Applications in the menu; the director's stand after. */
const meritFirst = (roles: string[]): boolean => roles.some((r) => navByRole[r]?.home === "merit_lists");
/** A scrutiny officer's queue stands before Applications in the menu; the merit officer's stands after. */
const scrutinyFirst = (roles: string[]): boolean => roles.some((r) => navByRole[r]?.home === "document_scrutiny");
export const canScrutinise = (roles: string[]): boolean => hasItem(roles, "document_scrutiny");

/** Who may approve a template, and record what the DLT portal or Meta said (template.publish). */
export const canPublishTemplates = (roles: string[]): boolean => roles.some((r) => ["ADM", "MKM"].includes(r));

/** A lead's timeline and follow-ups are read with lead.edit, which the marketing roles do not hold: for them both are always empty. */
export const seesLeadHistory = (roles: string[]): boolean => !roles.every((r) => r === "MKM" || r === "MKE");

export const canAddLead = (roles: string[]): boolean => roles.some((r) => ["DIR", "ADM", "TL", "CNS", "TC", "MKM", "MKE"].includes(r));

/** Document scrutiny and Applications, the home one first. */
const workOrder = (roles: string[]): string[] => (scrutinyFirst(roles) ? ["document_scrutiny", "applications"] : ["applications", "document_scrutiny"]);

// The phone bar holds up to five places with one short word each: Home, Overview, My Day, Leads, Seat Matrix, Inbox, Follow-ups, Identity checks, Setup and Users. Applications
// is there for the roles whose mobile list names it (scrutiny, merit and offers), and so is Document scrutiny, the home one first. Overview
// is there for the roles whose mobile list in rbac.yaml names it (the director and the leadership viewer), second after Home. A person
// whose roles hold more than five loses Users first, then the last of the rest. Inbox comes before Follow-ups for everyone who answers messages
// (a counsellor, team lead, tele-caller or director), and Identity checks then has a button on Staff home instead. An administrator's phone is for
// Identity checks, Setup and Users, so for a person who holds that role Inbox comes after Identity checks (R1-M7 pinned that bar), unless they also
// lead a team and so answer messages (decided 2026-12-22). Setup opens the setup home
// (Programmes and Intakes), which links Stages and Rules; the Duplicates page is reached from the Leads page on a phone.
export function phoneBar(roles: string[], lang: Lang): NavItem[] {
  const t = FRAME[lang];
  const work = workOrder(roles);
  const setupHref = canSetup(roles) ? "/staff/setup" : canOpenStages(roles) ? "/staff/setup/stages" : null;
  const inboxFirst = !roles.includes("ADM") || roles.includes("TL");
  // Templates is on the bar only where rbac.yaml's mobile list names it (marketing, who have no Setup home to reach it from).
  // The merit officer's phone list names Applications only; scrutiny and Payments go beside it, as there is no Staff home to reach them from.
  const onPhone = (id: string): boolean => roles.some((r) => navByRole[r]?.mobile.includes(id));
  // Communications leads the bar of a person who is only marketing, who also have Imports there (Staff home, which links it, is not theirs).
  const phonePlaces = ["home", ...(marketingOnly(roles) ? ["communications"] : []), ...(onPhone("merit_lists") ? ["merit_lists"] : []), ...(roles.some((r) => navByRole[r]?.mobile.includes("overview")) ? ["overview"] : []), "my_day", "leads", ...(onPhone("seat_matrix") && !onPhone("applications") ? ["seat_matrix"] : []), ...(inboxFirst ? ["inbox"] : []), "follow_ups", ...(onPhone("campaigns") ? ["campaigns"] : []), ...(onPhone("templates") ? ["templates"] : []), ...(marketingOnly(roles) ? ["imports"] : []),
    ...work.filter((id) => onPhone(id) || (id === "document_scrutiny" && onPhone("applications"))).flatMap((id) => (id === "applications" && onPhone("seat_matrix") ? [id, "seat_matrix"] : [id])), ...(onPhone("payments") || homeFor(roles) ? ["payments"] : []), "identity_checks", ...(inboxFirst ? [] : ["inbox"]), "consent_requests", "erasure_approvals", "breach_register", "audit_log", "setup", "users_roles"]
    .flatMap((id) => {
      if (id === "home") return homeFor(roles) ? [] : [{ label: t.staffHome, href: "/staff", icon: "home" as const }];
      if (id === "identity_checks") return canCheckIdentity(roles) ? [{ label: t.claimsShort, href: "/staff/claims", icon: "user" as const }] : [];
      if (id === "setup") return setupHref ? [{ label: t.setup, href: setupHref, icon: "doc" as const }] : [];
      const comp = COMPLIANCE_PAGES[id];
      if (comp) return hasItem(roles, id) ? [{ label: ctext(lang, comp.short ?? comp.label), href: comp.href, icon: comp.icon }] : [];
      const own = PRIVACY_PAGES[id];
      if (own) return hasItem(roles, id) ? [{ label: ptext(lang, own.short ?? own.label), href: own.href, icon: own.icon }] : [];
      const p = PAGES[id];
      return p && hasItem(roles, id) ? [{ label: (p.short ?? p.label)(lang), href: p.href, icon: p.icon }] : [];
    });
  // More than five: Users goes first, then, for the people with the Seat Matrix on their phone, My Day, which Staff home links to.
  const dropped = ["/staff/users", ...(onPhone("seat_matrix") ? ["/staff/my-day"] : [])];
  return dropped.reduce((places, href) => (places.length > 5 ? places.filter((i) => i.href !== href) : places), phonePlaces).slice(0, 5);
}

/** Who reads the count beside Payments: those who see the nightly gaps and check office payments. */
export const countsPayments = (roles: string[]): boolean => roles.some((r) => r === "DIR" || r === "ACC");

/** In the menu of these roles and not on their phone bar: Staff home then leads there. */
export const notOnPhone = (roles: string[], id: string): boolean => hasItem(roles, id) && !phoneBar(roles, "en").some((i) => i.href === PAGES[id]?.href);

// The staff shell with the pages that exist today. More pages join the nav as their milestones land. The follow-up count beside
// the nav item is the number of overdue follow-ups the person can see, or nothing when it cannot be read.
export async function StaffFrame({ session, roles, current, title, wide, children }: { session: SessionData; roles: string[]; current: string; title: string; wide?: boolean; children: ReactNode }) {
  const lang = staffLang(session);
  const t = FRAME[lang];
  const c = copy(lang);
  const claims = decodeClaims(session.accessToken);
  const email = claims.email ?? "";
  trackStaffView(claims.sub, current);
  const name = email.split("@")[0] || "Staff";
  let overdue: number | undefined;
  if (hasItem(roles, "follow_ups")) {
    try {
      overdue = (await overdueFollowUps(session)) ?? undefined;
    } catch {
      overdue = undefined;
    }
  }
  // The Inbox count is the threads with something unread that this person can open (up to 100, shown as 99+), or nothing when it cannot be read.
  let unread: number | undefined;
  if (hasItem(roles, "inbox")) {
    try {
      unread = (await inboxUnreadCount(session)) ?? undefined;
    } catch {
      unread = undefined;
    }
  }
  // The count beside scrutiny is what is in the queue, or nothing when it cannot be read.
  let toScrutinise: number | undefined;
  if (canScrutinise(roles)) {
    try {
      const s = await api<Summary>(session, "scrutiny_summary");
      toScrutinise = s.granted ? s.in_queue : undefined;
    } catch {
      toScrutinise = undefined;
    }
  }
  // For the director, the drafts that wait for them to publish; nothing when it cannot be read.
  let toPublish: number | undefined;
  if (roles.includes("DIR")) {
    try {
      toPublish = await api<number>(session, "merit_waiting");
    } catch {
      toPublish = undefined;
    }
  }
  // What waits for the director or the accounts officer: gaps of the nightly check and office payments to check. Nothing when it cannot be read.
  let toLookInto: number | undefined;
  if (countsPayments(roles)) {
    try {
      toLookInto = await api<number>(session, "payment_attention");
    } catch {
      toLookInto = undefined;
    }
  }
  const privacy = (id: string): NavItem[] => {
    const p = PRIVACY_PAGES[id];
    return p && hasItem(roles, id) ? [{ label: ptext(lang, p.label), href: p.href, icon: p.icon }] : [];
  };
  const compliance = (id: string): NavItem[] => {
    const p = COMPLIANCE_PAGES[id];
    return p && hasItem(roles, id) ? [{ label: ctext(lang, p.label), href: p.href, icon: p.icon }] : [];
  };
  const item = (id: string): NavItem[] => {
    const p = PAGES[id];
    return p && hasItem(roles, id) ? [{ label: p.label(lang), href: p.href, icon: p.icon, ...(id === "follow_ups" && overdue ? { count: fmtCount(overdue), urgent: true } : {}), ...(id === "inbox" && unread ? { count: unread > 99 ? "99+" : unread } : {}), ...(id === "document_scrutiny" && toScrutinise ? { count: fmtCount(toScrutinise) } : {}), ...(id === "merit_lists" && toPublish ? { count: fmtCount(toPublish) } : {}), ...(id === "payments" && toLookInto ? { count: fmtCount(toLookInto), urgent: true } : {}) }] : [];
  };
  // Programmes and Intakes is the Setup home; it sits first in the Setup group.
  const programmes: NavItem[] = canSetup(roles) ? [{ label: t.programmes, href: "/staff/setup", icon: "doc" as const }] : [];
  // Whether a college lets parents start an enquiry is a Setup setting, so it sits with the people who can open Setup.
  const parentPath: NavItem[] = canSetup(roles) ? [{ label: t.parentPath, href: "/staff/setup/parent-path", icon: "lock" as const }] : [];
  const documents: NavItem[] = canSetup(roles) ? [{ label: t.documents, href: "/staff/setup/documents", icon: "doc" as const }] : [];
  const fees: NavItem[] = canSetup(roles) ? [{ label: t.fees, href: "/staff/setup/fees", icon: "rupee" as const }] : [];
  const people: NavItem[] = canCheckIdentity(roles) ? [{ label: t.claims, href: "/staff/claims", icon: "user" as const }] : [];
  const work = workOrder(roles);
  // A person with Applications and no Leads page searches applications from the top bar.
  const searchesApplications = canOpenApplications(roles) && !hasItem(roles, "leads");
  // An accounts officer has neither: theirs looks for a payment by its application or receipt number.
  const searchesPayments = !searchesApplications && hasItem(roles, "payments") && !hasItem(roles, "leads");
  // The Seat Matrix follows Applications for the director and the merit officer, Imports for the administrator, and Overview otherwise.
  const seatAfter = canOpenApplications(roles) ? "applications" : canImport(roles) ? "imports" : "overview";
  const withSeats = (ids: string[]): string[] => ids.flatMap((id) => (id === seatAfter ? [id, "seat_matrix"] : [id]));
  // Merit Lists: first for the merit officer, and after Applications (and before the Seat Matrix) for the director.
  const withMerit = (ids: string[]): string[] => (meritFirst(roles) ? ["merit_lists", ...ids] : ids.flatMap((id) => (id === "applications" ? [id, "merit_lists"] : [id])));
  const ids = withMerit(withSeats(["leads", "inbox", ...(marketingOnly(roles) ? [] : ["communications"]), "follow_ups", ...work, "duplicates", "imports"]));
  // Payments follows the last of Applications, Merit Lists and the Seat Matrix these roles have; with none of them it stands alone above.
  const after = Math.max(...["applications", "merit_lists", "seat_matrix"].map((id) => (hasItem(roles, id) ? ids.indexOf(id) : -1)));
  if (after >= 0) ids.splice(after + 1, 0, "payments");
  const groups: NavGroup[] = [
    { label: t.home, items: [...withSeats(["overview"]).flatMap(item), ...item("my_day"), ...(homeFor(roles) ? [] : [{ label: t.staffHome, href: "/staff", icon: "home" as const }]), ...(after >= 0 ? [] : item("payments"))] },
    { label: c("groupLeads"), items: ids.flatMap(item) },
    { label: ptext(lang, "groupPrivacy"), items: ["consent_requests", "erasure_approvals", "retention_periods"].flatMap(privacy) },
    { label: ctext(lang, "groupAudit"), items: ["breach_register", "audit_log"].flatMap(compliance) },
    { label: t.people, items: people },
    // Templates is a Setup page for those with Setup; marketing, who have none, find it under Messages.
    { label: t.messages, items: [...(marketingOnly(roles) ? item("communications") : []), ...item("campaigns"), ...(canSetup(roles) ? [] : item("templates"))] },
    { label: t.setup, items: [...programmes, ...["application_forms", "stages_rules", "nba_rules", ...(canSetup(roles) ? ["templates"] : [])].flatMap(item), ...parentPath, ...documents, ...fees, ...["users_roles"].flatMap(item)] },
  ].filter((g) => g.items.length > 0);
  const phoneNav = phoneBar(roles, lang).map((i) => ({ ...i, current: i.href === current || (i.href.startsWith("/staff/setup") && current.startsWith("/staff/setup")) || (i.href === "/staff/leads" && current === "/staff/duplicates") || (i.href === "/staff/privacy" && current.startsWith("/staff/privacy") && !current.startsWith("/staff/privacy/approvals")) || (i.href === "/staff/breach" && current.startsWith("/staff/breach")) || (i.href === "/staff/seat-matrix" && current.startsWith("/staff/seat-matrix")) || (i.href === "/staff/merit" && current.startsWith("/staff/merit")) || (i.href === "/staff/payments" && current.startsWith("/staff/payments")) }));
  const shell = (
    <StaffShell
      lang={lang}
      labels={searchesApplications ? { ...t.shell, searchPlaceholder: apps(lang)("search") } : searchesPayments ? { ...t.shell, searchPlaceholder: pay(lang, "s_search") } : t.shell}
      groups={groups}
      currentHref={current}
      user={{ name, initials: name.slice(0, 2).toUpperCase(), role: roles.map((r) => roleName(r, lang)).join(", ") || t.noRole }}
      title={title}
      wide={wide}
      searchAction={searchesApplications ? "/staff/applications/action" : searchesPayments ? "/staff/payments/action" : "/staff/leads/action"}
      phoneSearchHref={searchesApplications ? "/staff/applications" : searchesPayments ? "/staff/payments" : "/staff/leads?find=1"}
      showAsk={false}
      userFoot={<div className="[&_button]:h-auto [&_button]:text-balance [&_button]:whitespace-normal [&_button]:py-2.5 [&_button]:text-left"><LogOut lang={lang} variant="quiet" /></div>}
      phoneActions={canAddLead(roles) ? <IconLink icon="plus" label={c("addLead")} href="/staff/leads/new" /> : undefined}
      actions={
        <>
          {canAddLead(roles) ? (
            <Button variant="primary" icon="plus" asChild>
              <a href="/staff/leads/new">{c("addLead")}</a>
            </Button>
          ) : null}
          {toggle(current, lang, t.language)}
        </>
      }
      bottomNav={phoneNav}
    >
      {children}
      <MarginRow className="lg:hidden" columnClassName="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-1">
        <LogOut lang={lang} variant="quiet" />
        {toggle(current, lang, t.language, "md:hidden")}
      </MarginRow>
    </StaffShell>
  );
  return (
    <OfflineBanner lang={lang} seal={college().seal}>
      <ReminderOwnerCheck />
      {shell}
    </OfflineBanner>
  );
}
