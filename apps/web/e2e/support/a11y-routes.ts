// Each group starts with a clean backend. Form steps run in order so the next page has its real session.
// /design and its variants are component previews outside R1.
export const routes = {
  public: ["/", "/accessibility", "/offline", "/privacy", "/programmes", "/programmes/[slug]", "/enquire/taken"],
  login: ["/sign-in", "/sign-in/verify", "/staff/sign-in", "/staff/mfa"],
  applicant: ["/enquire", "/enquire/verify", "/account", "/account/documents", "/account/apply", "/account/application/[id]", "/account/application/[id]/check", "/account/privacy", "/account/messages", "/account/payments", "/account/payments/checkout", "/account/payments/[id]", "/privacy/withdraw"],
  family: ["/parent/start", "/parent/verify", "/parent/identify", "/parent/consent", "/parent/child", "/claim", "/claim/verify", "/claim/identify", "/staff/claims"],
  ravi: ["/staff/leads", "/staff/leads/[id]", "/staff/leads/new", "/staff/follow-ups", "/staff/my-day", "/staff/inbox", "/staff/inbox/[id]"],
  admin: ["/staff", "/staff/users", "/staff/duplicates", "/staff/imports", "/staff/setup", "/staff/setup/documents", "/staff/setup/fees", "/staff/setup/forms", "/staff/setup/forms/[programmeId]", "/staff/setup/next-best-action",
    "/staff/setup/onboarding", "/staff/setup/parent-path", "/staff/setup/stages", "/staff/setup/templates", "/staff/setup/templates/new", "/staff/setup/templates/[id]"],
  director: ["/staff/applications", "/staff/communications", "/staff/overview", "/staff/overview/list", "/staff/overview/pilot", "/staff/privacy/approvals", "/staff/seat-matrix", "/staff/seat-matrix/[programme]", "/staff/merit", "/staff/merit/[programme]"],
  merit: ["/staff/merit/scores"],
  accounts: ["/staff/payments", "/staff/payments/new", "/staff/payments/checks", "/staff/payments/[id]"],
  officer: ["/staff/scrutiny", "/staff/scrutiny/[id]"],
  marketing: ["/staff/campaigns", "/staff/campaigns/new", "/staff/campaigns/[id]"],
  dpo: ["/staff/audit", "/staff/breach", "/staff/breach/[id]", "/staff/privacy", "/staff/privacy/new", "/staff/privacy/retention", "/staff/privacy/[id]"],
} as const;
