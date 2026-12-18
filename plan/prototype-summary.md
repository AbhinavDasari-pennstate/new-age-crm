# Prototype summary: "New Age CRM & Admissions" (single HTML file)

Clickable front-end prototype, no backend. Vanilla JS, ~1,000 seeded fake leads, localStorage only.
Fictional institution: Horizon University College (Malaysia: KL, PJ, Penang, Ipoh, Online campuses).
Programmes Pre-U to PhD plus professional (CLP, ACCA). 4 intakes a year. Light/dark theme.
Role switcher shows 16 roles, each with its own nav, permissions (~40 granular perms) and data scope.

## Target users of the real product (per owner)
College students, college professors, admin staff. NOTE: prototype is almost entirely an
admissions/recruitment CRM. Current-student and faculty use is barely covered (faculty only as interview panel).

## Roles in prototype
Head of Admissions, CRM Admin, Marketing Manager, Digital Marketing Exec, Counselling Team Lead,
Admissions Counsellor, International Admissions Officer, Pre-sales/Contact Centre, Application Processing
Officer, PG Admissions Coordinator, Interview Panel Member (faculty), Committee Chair, Admissions Officer
(offers), Finance Exec, Partner Agent (external), Applicant (portal preview).

## Modules (views)
- Home: My Day (role-specific task list, follow-ups due).
- Dashboards: Admissions Overview (every number drills to the leads), Targets & Forecast (yield-based),
  Marketing Dashboard (source/campaign attribution, click to enrolment), Communication Dashboard (WA/email/SMS delivery, failures).
- Leads: Manage Leads (filters, saved views, bulk actions, PII masking by permission), Lead record (timeline,
  call/communication logs, notes, follow-ups, relationships, stage + sub-reason, lead score), Follow-ups & Calendar,
  Duplicate Check (manual merge), Offline Upload Logs (fair/school imports with dedupe).
- Lead stages: Untouched, Hot, Warm, Cold, Join Later, Not Interested, Disqualified, Converted.
- Journey: Unverified > Verified (OTP) > Application Started > Paid & Submitted > Documents Verified > Offer Issued > Offer Accepted > Enrolled in SIS.
- Applications: Application Manager (board/list), Document & Credential Check (foreign credential equivalency,
  eligibility exceptions), Interview Scheduling (PG/PhD panels, MS Teams), My Panel Evaluations (conflict-of-interest
  declaration, rubric scoring), Admissions Committee (recommendation, second approval on rejection), Offers & Enrolment
  (issue offer, waitlist, defer, push to SIS, retry failures), Yield & Melt Risk (explained risk signals),
  Visa & Pre-arrival (EMGS student pass, insurance, accommodation, airport pickup, orientation), Scholarships (fund budgets,
  recommendations from committee scores), Payments (iPay88/Stripe app fees, deposits, refunds).
- Marketing: WhatsApp Inbox (24h window rule, templates), Campaign Manager (UTM), Automations (visual trigger journeys
  with node counts), Template Manager, Events & Open Days (registration, QR check-in, adds to score), Agents & Partners
  (contracts, territories, commission).
- Reports: Report Library (drillable, export, scheduled email).
- Setup: Form Builder, Forms & Widgets, User Access Control (role + scope + field masking, Entra ID SSO),
  Stages/Rules/Scoring (versioned), Admissions Process & RACI, Privacy & Consent (PDPA/GDPR, DSR, retention),
  Programmes & Intakes, Integrations (WhatsApp Business, SendGrid, Stripe, Meta Lead Ads, Google Ads, cloud telephony, Entra ID), Audit Log.
- Public/applicant: Enquiry form, Application form, Applicant Portal (status, interview invite, offer acceptance).
- "Ask New Age AI": keyword-matched canned analytics answers with drilldown (not a real LLM).

## Lead sources
Facebook, Google Ads, Instagram, TikTok, organic, website widget, WhatsApp, live chat, education fairs, school visits,
walk-in, referral (student ambassador), partner agent, study-portal APIs.
