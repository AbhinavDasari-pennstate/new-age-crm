import type { IconName } from "../ui/icon";

export type NavItem = {
  label: string;
  href: string;
  icon: IconName;
  // Count shown at the right of the item. Rules for each count are in blueprint section 6.2.
  count?: number | string;
  // The count means "needs action now" (overdue follow-ups, for example).
  urgent?: boolean;
};

export type NavGroup = { label: string; items: NavItem[] };

// Staff nav groups from blueprint section 6.1, in order. A role sees the subset its permissions
// allow (section 6.2); the shell renders whatever groups it is given. "Ask New Age" is a top bar
// button on every page, not a nav item.
export const staffNavGroups: NavGroup[] = [
  { label: "Home", items: [{ label: "My Day", href: "/my-day", icon: "home" }] },
  {
    label: "Insights",
    items: [
      { label: "Admissions Overview", href: "/overview", icon: "matrix" },
      { label: "Targets and Forecast", href: "/targets", icon: "flag" },
      { label: "Marketing and Sources", href: "/marketing", icon: "search" },
      { label: "Communications", href: "/communications", icon: "chat" },
    ],
  },
  {
    label: "Leads",
    items: [
      { label: "Leads", href: "/leads", icon: "user" },
      { label: "Follow-ups", href: "/follow-ups", icon: "flag" },
      { label: "Duplicates", href: "/duplicates", icon: "user" },
      { label: "Imports", href: "/imports", icon: "doc" },
    ],
  },
  {
    label: "Applications",
    items: [
      { label: "Applications", href: "/applications", icon: "doc" },
      { label: "Document Scrutiny", href: "/scrutiny", icon: "doc" },
      { label: "Reviews", href: "/reviews", icon: "doc" },
      { label: "Interviews", href: "/interviews", icon: "calendar" },
      { label: "Committee", href: "/committee", icon: "user" },
      { label: "Merit and Offers", href: "/offers", icon: "doc" },
      { label: "Seat Matrix", href: "/seat-matrix", icon: "matrix" },
    ],
  },
  {
    label: "Money",
    items: [
      { label: "Payments and Refunds", href: "/payments", icon: "rupee" },
      { label: "Scholarships and Concessions", href: "/scholarships", icon: "rupee" },
      { label: "Partner Commissions", href: "/commissions", icon: "rupee" },
    ],
  },
  {
    label: "Engage",
    items: [
      { label: "Inbox", href: "/inbox", icon: "inbox" },
      { label: "Campaigns", href: "/campaigns", icon: "mail" },
      { label: "Automations", href: "/automations", icon: "more" },
      { label: "Templates", href: "/templates", icon: "doc" },
      { label: "Events", href: "/events", icon: "calendar" },
      { label: "Channel Partners", href: "/partners", icon: "user" },
    ],
  },
  {
    label: "Approvals",
    items: [
      { label: "AI Proposals", href: "/approvals/ai", icon: "ask" },
      { label: "Refunds", href: "/approvals/refunds", icon: "rupee" },
      { label: "Rejections", href: "/approvals/rejections", icon: "flag" },
      { label: "Eligibility Exceptions", href: "/approvals/exceptions", icon: "doc" },
    ],
  },
  {
    label: "Privacy",
    items: [
      { label: "Consent and Requests", href: "/privacy/requests", icon: "lock" },
      { label: "Breach Register", href: "/privacy/breaches", icon: "flag" },
      { label: "Audit Log", href: "/privacy/audit", icon: "doc" },
    ],
  },
  {
    label: "Setup",
    items: [
      { label: "Programmes and Intakes", href: "/setup/programmes", icon: "calendar" },
      { label: "Forms", href: "/setup/forms", icon: "doc" },
      { label: "Stages and Rules", href: "/setup/stages", icon: "more" },
      { label: "Users and Roles", href: "/setup/users", icon: "user" },
      { label: "Templates and DLT", href: "/setup/templates", icon: "doc" },
      { label: "Integrations", href: "/setup/integrations", icon: "more" },
      { label: "AI Settings", href: "/setup/ai", icon: "ask" },
    ],
  },
];
