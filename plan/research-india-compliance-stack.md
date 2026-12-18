# New Age admissions CRM: India compliance and stack research

Prepared by master-finder, 18 Dec 2026. NOT LEGAL ADVICE. Every row marked LAWYER needs an Indian data-protection lawyer before real applicant data goes in.

## Plain answer first

1. DPDP is the governing law. The final DPDP Rules 2025 were notified on 13 Nov 2025 (G.S.R. 846(E)). Rule 4 (consent managers) started 13 Nov 2026; almost every obligation that shapes the product (notice, security, breach, children, rights, retention) starts 13 May 2027 (18 months). A proposal to cut this to 12 months was REPORTED in Jan 2026 but, per secondary sources, not notified as of Dec 2026. Build to the full rule set now.
2. Biggest product risk: under-18 applicants. Verifiable parental consent is required before processing a child's data. The education-institution exemption only covers "tracking and behavioural monitoring" for the institution's educational activities or the safety of children "enrolled". A prospect who is not yet enrolled, and marketing nurture, very likely fall outside it. Design for parental consent on every under-18 lead. LAWYER.
3. Roles: the college is the Data Fiduciary; New Age (SaaS vendor) is a Data Processor. The contract must carry security obligations (Rule 6(1)(f)).
4. Data residency: not required by DPDP today for a normal (non-significant) fiduciary, but CERT-In requires logs kept within Indian jurisdiction for 180 days, and SDFs can be told to localise. Keep everything in India (Mumbai primary): cheap to do now, expensive later.
5. AI: the Anthropic first-party API cannot keep inference in India (only "us" or "global"; workspace storage geo "us" only). Amazon Bedrock offers an India geo profile for Claude Sonnet 5 that routes only between Mumbai and Hyderabad. Use Bedrock in ap-south-1 for any call that carries applicant data.
6. Aadhaar: do not collect or store Aadhaar numbers. Use DigiLocker documents and APAAR/ABC ID instead. LAWYER.

## Part A. Requirements table

Legend for source status: VERIFIED = primary text read this run; GAZETTE COPY = full gazette text read from a third-party reproduction (dpdpa.com PDF), not from egazette.gov.in; REPORTED = only seen in a secondary source or search excerpt.

### A1. DPDP Act 2023 and DPDP Rules 2025

| # | Rule | Source and date | What the system must do | Priority |
|---|---|---|---|---|
| D1 | Commencement | DPDP Rules r.1(2)-(4), G.S.R. 846(E), 13 Nov 2025. GAZETTE COPY: https://dpdpa.com/DPDP_Rules_2025_English_only.pdf. Quote: "Rules 3, 5 to 16, 22 and 23 shall come into force eighteen months after the date of publication" | Treat 13 May 2027 as the hard date for all product obligations below; Rule 4 (consent managers) live from 13 Nov 2026. Ship compliant from v1 since pilots with real data will cross that date. | MUST |
| D2 | Possible shortened timeline | MeitY stakeholder proposal, 22 Jan 2026, REPORTED (Business Standard https://www.business-standard.com/technology/tech-news/meity-may-cut-compliance-timeline-for-key-dpdp-rules-to-12-months-126012201293_1.html; status "not notified as of 9 Dec 2026" per theprivacylabs.com, REPORTED) | No change to plan; re-check egazette before launch. | SHOULD |
| D3 | Notice (r.3) | r.3, GAZETTE COPY. Notice must be understandable on its own, give "an itemised description of such personal data", the specified purpose(s), and a link to withdraw consent "with the ease of doing so being comparable to that with which such consent was given", exercise rights, and complain to the Board | Every capture point (enquiry form, fair upload, WhatsApp opt-in, application) shows a per-purpose notice with an itemised field list. Store notice version id + timestamp per consent. One-click withdraw in the applicant portal and in every message footer. Per-purpose consent (counselling contact, marketing, application processing, scholarship) never bundled. | MUST |
| D4 | Consent record and withdrawal | Act and r.3 (above); PIB backgrounder 17 Nov 2025 VERIFIED https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf: "Individuals may withdraw their consent at any time." | Consent ledger table (append-only): principal, purpose, notice version, channel, timestamp, withdrawn_at. Withdrawal must stop campaigns and automations within the same job cycle. Imported leads (fairs, agents, school lists) arrive "consent unknown" and are blocked from marketing until consent is captured. | MUST |
| D5 | Consent managers (r.4, First Schedule) | r.4 in force 13 Nov 2026; Consent Manager must be "a company incorporated in India", net worth "not less than two crore rupees". GAZETTE COPY | Not required to integrate now. Design the consent ledger with an external "consent artefact id" field so a registered Consent Manager can be plugged in later. | SHOULD |
| D6 | Security safeguards (r.6) | r.6(1)(a)-(g), GAZETTE COPY: encryption, obfuscation, masking or "virtual tokens"; access control; "appropriate logs, monitoring and review"; backups; retain "such logs and personal data for a period of one year"; contract clause with the Processor | Encryption at rest and in transit; field-level masking by permission (the prototype already masks PII); RBAC plus Postgres RLS; immutable access log of who viewed which applicant record; daily backups with tested restore; DPA template between college and New Age. | MUST |
| D7 | Breach notice to individuals (r.7(1)) | r.7(1), GAZETTE COPY: "without delay", via user account or registered channel, with description, consequences, mitigation, safety steps, contact | Incident module that can bulk-notify affected applicants (and their parents for minors) by email/SMS/portal banner from a template with those 5 fields. | MUST |
| D8 | Breach notice to Board (r.7(2)) | r.7(2)(a) "without delay" initial; r.7(2)(b) "within seventy-two hours of becoming aware" detailed report. GAZETTE COPY | Breach runbook with two clocks: initial Board intimation immediately, full report by T+72h. System can export: affected record count, data categories, timeline, intimation log. The college (fiduciary) files; New Age must notify the college fast enough (contract: within a few hours, aligned with CERT-In 6h, see C1). | MUST |
| D9 | Penalties | PIB backgrounder VERIFIED: up to Rs 250 crore for security failure; up to Rs 200 crore each for breach non-notification and children's obligations; up to Rs 50 crore otherwise | Drives priority: security, breach and child-data features are launch blockers. | MUST |
| D10 | Retention of logs (r.8(3)) | r.8(3), GAZETTE COPY: retain personal data, "associated traffic data and other logs of the processing for a minimum period of one year from the date of such processing", then erase unless another law needs longer | Processing logs (who/what/when) kept >= 1 year, then auto-purged. Combine with CERT-In 180-day log rule (C2). | MUST |
| D11 | Erasure when purpose ends | Act s.8(7) (REPORTED, Act text not fetched this run); Third Schedule fixed periods apply only to large e-commerce, gaming and social media (GAZETTE COPY), not colleges | Per-purpose retention policy configurable per college: e.g. non-converted leads erased after N months of no contact; rejected applications after the appeal window; enrolled records handed to the SIS then erased from CRM. Nightly purge job with audit trail. Legal-hold flag. Exact periods: LAWYER plus college records policy. | MUST |
| D12 | 48-hour pre-erasure notice | r.8(2), GAZETTE COPY: "At least forty-eight hours before completion of the time period for erasure", inform the principal. Strictly tied to Third Schedule classes | Not strictly binding on colleges, but cheap: send "your enquiry data will be deleted on X, log in to keep it" before purge. | SHOULD |
| D13 | Contact for questions (r.9) | r.9, GAZETTE COPY: publish DPO or responsible person contact "prominently" on website or app and in every rights response | Footer + privacy page + every rights-request email shows the college's DPO/grievance contact (configurable per tenant). | MUST |
| D14 | Rights and grievance in 90 days (r.14) | r.14(3), GAZETTE COPY: grievance response "within a reasonable period not exceeding ninety days"; r.14(4) nomination; r.14(5) "application reference number, enrolment ID" are valid identifiers | Applicant/parent self-service: download my data, correct, erase, nominate, raise grievance. Staff queue with 90-day SLA clock and escalation. Identify requester by application number or enrolment ID. | MUST |
| D15 | Verifiable parental consent (r.10) | r.10(1), GAZETTE COPY: verifiable consent of the parent "before the processing of any personal data of a child", with due diligence that the parent is an identifiable adult, by reference to reliable identity/age details or a "virtual token" from an authorised entity incl. "Digital Locker". "adult" = completed 18 years | Age gate at first capture (DOB or "I am under 18"). Under-18: hold the lead in a restricted state (no profiling, no marketing, minimal fields) until a parent completes consent. Parent flow: parent identifies, verifies via DigiLocker age/identity token (or existing verified record), gives per-purpose consent. Store proof reference, not the ID document. Parent becomes co-principal on the record. | MUST |
| D16 | Education exemption (r.12, Fourth Schedule Part A item 3) | Fourth Schedule, GAZETTE COPY: educational institution exempt from s.9(1) and 9(3) only where "Processing is restricted to tracking and behavioural monitoring" (a) "for the educational activities of such institution" or (b) "in the interests of safety of children enrolled with such institution". "educational institution" = "an institution of learning that imparts education, including vocational education" | Do NOT rely on the exemption for recruitment, lead scoring or marketing of prospects. It may cover monitoring of enrolled minors (attendance, LMS) later. New Age as a vendor is not itself the educational institution. LAWYER: whether post-offer, pre-enrolment processing qualifies. | MUST |
| D17 | No tracking or targeted ads at children | Act s.9(3) (REPORTED: content from Act, not fetched this run; existence of s.9(3) confirmed by r.12 GAZETTE COPY) | Lead scoring, behavioural tracking pixels, retargeting audiences and "melt risk" models must exclude under-18 records unless the exemption clearly applies. Marketing pixel export (Meta/Google custom audiences) blocks minors. | MUST |
| D18 | Persons with disability guardian consent (r.11) | r.11, GAZETTE COPY | If an applicant declares a lawful guardian, same verified-guardian consent flow as D15. | SHOULD |
| D19 | Significant Data Fiduciary (r.13) | r.13, GAZETTE COPY: annual DPIA and audit, algorithm due diligence, possible localisation of specified data. SDF status is by government notification under Act s.10 (REPORTED, Act not fetched); no SDF notification for education found (NOT CHECKED) | Unlikely for a single college; possible for a large multi-campus university group or for New Age if it became a fiduciary. Keep DPIA template and algorithm documentation (lead scoring, AI agent) ready. | SHOULD |
| D20 | Cross-border transfer (r.15) | r.15, GAZETTE COPY: transfer allowed subject to requirements the Government may specify regarding making data available to a foreign State. Act s.16 negative list (REPORTED, none notified per secondary sources, NOT CHECKED) | Keep all personal data in India by default; maintain a sub-processor register with country per vendor; any non-India sub-processor (email, analytics, AI) is a named, switchable exception. | MUST |
| D21 | Board is digital, appeals to TDSAT | PIB backgrounder VERIFIED | Nothing to build beyond D7, D8, D14 exports. | SHOULD |

### A2. CERT-In Directions 2022

| # | Rule | Source and date | What the system must do | Priority |
|---|---|---|---|---|
| C1 | 6-hour incident reporting | CERT-In Direction under IT Act s.70B(6), 28 Apr 2022, in effect 60 days after issue. REPORTED via Khaitan & Co summary https://khaitanco.com/sites/default/files/2022-04/Ergo_30042022.pdf: report Annexure I incidents (incl. data breach, data leak, unauthorised access) "within 6 (six) hours of noticing". Primary PDF NOT VISITED (cert-in.org.in timed out) | Alerting that pages on-call within minutes; incident form pre-filled for CERT-In; named Point of Contact registered with CERT-In. Contract: New Age notifies the college within hours, not days. | MUST |
| C2 | 180-day logs in India | Same source: "enable logs of all their ICT systems and maintain them securely for a rolling period of 180 (one hundred and eighty) days within Indian jurisdiction" | App, auth, DB and infra logs shipped to an India-region log store, retained >= 180 days (use 365 to also meet DPDP r.6/r.8(3)). | MUST |
| C3 | NTP sync | Same source: connect to NIC or NPL NTP or servers traceable to them; other sources must "not deviate from NPL and NIC" | Managed cloud hosts are normally synced to the provider time source; document traceability and log in UTC with offsets. LAWYER/infra check that AWS Time Sync counts as traceable. | SHOULD |

### A3. Aadhaar, DigiLocker, APAAR

| # | Rule | Source and date | What the system must do | Priority |
|---|---|---|---|---|
| U1 | Aadhaar Data Vault | UIDAI ADV FAQ "Updated as on 03.11.2025" VERIFIED https://www.uidai.gov.in/images/FAQs_Aadhaar_Data_Vault_03112025_v10.pdf: "All REs storing full Aadhaar number ... are required to implement Aadhaar data vault" with HSM (FIPS 140-2 Level 3); reference keys replace Aadhaar numbers everywhere; Aadhaar PDF from eKYC "shall only be stored in encrypted manner inside ADV". Revised ADV circular 18 Jul 2025 (REPORTED) | Do not store Aadhaar numbers or Aadhaar PDFs at all. Block 12-digit Aadhaar patterns in free-text fields and uploads (detect and redact). If a college insists, it must use a UIDAI-compliant ADV-as-a-service, not our DB. | MUST |
| U2 | Can a private college collect Aadhaar | Post-2018 Puttaswamy and 2019 amendment, private entities only on voluntary/authorised basis (REPORTED, not fetched) | Never make Aadhaar a required field. Offer alternatives: passport, DigiLocker-issued marksheets, APAAR ID. LAWYER. | MUST |
| U3 | DigiLocker as verification route | DPDP r.10(2)(b) names "Digital Locker Service Provider" tokens for parental age/identity (GAZETTE COPY) | Integrate DigiLocker (requester/issuer partner) for parent age verification and for pulling Class 10/12 marksheets. Partner onboarding is a separate approval track. NOT CHECKED: DigiLocker partner API terms. | SHOULD |
| U4 | APAAR / ABC ID | MoE letter F.16-5/2020-TEL dated 29 May 2026 asking HEIs to upload 2025 records to NAD-ABC by 30 Jun 2026; 26.35 crore APAAR IDs by 2 Jul 2026. REPORTED (Careers360, PIB factsheet in search excerpt) | Optional APAAR/ABC ID field on the application; at enrolment, hand to SIS. Do not assume it is mandatory for admission (no UGC text found saying so). | SHOULD |

### A4. Telecom and messaging (TRAI, WhatsApp)

| # | Rule | Source and date | What the system must do | Priority |
|---|---|---|---|---|
| T1 | TCCCPR 2018 and DLT | TRAI TCCCPR 2018; Second Amendment Regulations notified 12 Feb 2025 (REPORTED, JSA https://www.jsalaw.com/wp-content/uploads/2025/02/JSA-Prism-Telecommunications_February-2025_TCCCPR-amendments.Final_.pdf). Header suffixes -P, -S, -T, -G (REPORTED) | Each college registers as a Principal Entity on an operator DLT; every SMS sender header and template is registered and its DLT ids stored in the template library. Sending blocked for unregistered templates. Classify each template promotional / service / transactional. | MUST |
| T2 | Promotional vs service voice calls | Feb 2025 amendment: 140 series for promotional, 1600 series for service/transactional (REPORTED, fonearena); TRAI clarified Jul 2026 that 140 calls can be blocked via DND (REPORTED). 1600 mandate directions so far cover BFSI and RBI/SEBI/PFRDA entities (TRAI direction 19 Nov 2025, PR 151/2025, REPORTED) | Counsellor outbound calls via a cloud telephony provider on registered numbers. Store and honour DND/preference per number; scrub promotional calls/SMS against the NCPR (DND) registry via the provider. No personal 10-digit numbers for telemarketing. | MUST |
| T3 | WhatsApp Business Platform | Meta pricing doc VERIFIED https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing.md: per-message billing since 1 Jul 2025; categories Marketing, Utility, Authentication, Service; "you can only send messages to WhatsApp users who have opted in"; INR billing must be adopted "by December 31, 2026" for India Sold-To accounts or delivery stops 1 Jan 2027; from 1 Oct 2026 service and in-window utility messages are charged | Use a BSP or Cloud API; store WhatsApp opt-in per number linked to the DPDP consent ledger; template categories mapped to purposes; marketing templates blocked for minors without parental consent (D15, D17). Cost dashboard per category. | MUST |

### A5. Payments

| # | Rule | Source and date | What the system must do | Priority |
|---|---|---|---|---|
| P1 | No card storage by merchants | RBI (Regulation of Payment Aggregators) Directions 2025, RBI/DPSS/2025-26/141, 15 Sep 2025, page updated 11 Nov 2026. VERIFIED https://rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12896, Annexure-1 para 2.1: "The customer card credentials shall not be stored within the database or the server accessed by the merchant." | Never touch card data: hosted checkout / redirect from an RBI-authorised PA (Razorpay, PayU, Cashfree; authorisation status per PA NOT CHECKED). Store only order id, payment id, status, amount, method type. Webhook signature verification. Reconciliation view for Finance role. | MUST |
| P2 | UPI | NOT CHECKED (no source fetched) | UPI intent/QR through the PA checkout, mobile-first. | SHOULD |
| P3 | UGC fee refund | UGC fee refund policy 2024-25: full refund if withdrawal by 30 Sep, deduction capped at Rs 1,000 processing fee up to 31 Oct, percentage table after. REPORTED (Careers360, Tribune, 14 Jun 2024); policy said to continue until revised, UGC notice 27 Oct 2025 (REPORTED, garbled excerpt) | Refund calculator driven by a per-session policy table (dates, caps, percentage slabs), not hard-coded. Withdrawal request flow with timestamps that prove the withdrawal date; refund SLA tracking; audit trail. Verify current UGC notice before each intake. LAWYER for deemed/private university applicability. | MUST |

### A6. Admissions-specific

| # | Rule | Source and date | What the system must do | Priority |
|---|---|---|---|---|
| H1 | Anti-ragging undertaking | UGC Regulations on Curbing the Menace of Ragging 2009 and amendments; online undertaking by student and parent each academic year via antiragging.in / amanmovement.org; admission form must carry the undertaking reference number. REPORTED (Careers360; UGC second-amendment gazette https://www.ugc.gov.in/pdfnews/8091137_gazette-antiragging-Second-Amendment.pdf not opened) | Application/enrolment checklist item "anti-ragging undertaking reference no." for student and parent, with link out; enrolment blocked until filled. No integration with antiragging.in assumed. | MUST |
| H2 | Reservation categories and PwD | DPDP has no special category for caste; SPDI Rules 2011 under IT Act s.43A (REPORTED; repealed when DPDP s.44 takes effect, REPORTED) | Treat SC/ST/OBC/EWS, PwD, income and health fields as high-risk: separate table, column-level permission (visible only to eligibility verifiers and committee), excluded from AI agent context by default, excluded from marketing segments and lead scoring, masked in exports. Category certificates verified then stored as verification status, not long-term files. | MUST |
| H3 | Accessibility | RPwD Act s.46 (service providers incl. private) and CCPD orders applying GIGW/BIS IS 17802 to private platforms (REPORTED, Deque/AZB); GIGW 3.0 formally applies to government sites (NOT CHECKED); draft RPwD amendment rules 2026 (REPORTED, Mondaq) | Build to WCAG 2.2 AA (basis of IS 17802 and GIGW 3.0): keyboard paths, screen-reader labels, contrast in both themes, captions, accessible PDFs for offer letters. Accessibility statement page. | MUST |
| H4 | CUET / entrance scores | NOT CHECKED (no NTA source fetched) | Score import by CSV with field mapping and checksum; never scrape NTA. | SHOULD |
| H5 | NRI / foreign nationals | NOT CHECKED (UGC internationalisation, FRRO/e-FRRO not fetched) | Separate international pipeline (the prototype's Malaysian EMGS visa flow must be replaced by India's student visa and FRRO registration steps). | SHOULD |
| H6 | Language | NOT CHECKED | Notices and consent screens in English plus the college's state language (DPDP Act allows Eighth Schedule languages, REPORTED). Store notice translations per version. | SHOULD |

### A7. Data residency

| # | Rule | Source and date | What the system must do | Priority |
|---|---|---|---|---|
| R1 | Is India residency required? | DPDP r.15 allows transfer subject to government requirements; r.13(4) lets government restrict specified data of SDFs from leaving India (GAZETTE COPY). CERT-In requires logs "within Indian jurisdiction" (C2, REPORTED). PIB: SDFs may face "local storage where needed" (VERIFIED) | Legally: not required for a normal fiduciary's records today, except logs. Practically: host DB, files, backups, logs and AI inference in India. It removes a sales objection with colleges and avoids a forced migration if rules tighten. LAWYER to confirm per college (government-aided colleges may have state IT policies). | SHOULD (MUST for logs) |

## Part B. Stack findings

### B1. Database and auth

- Supabase offers "South Asia (Mumbai), ap-south-1"; it is the only India region listed. VERIFIED https://supabase.com/docs/guides/platform/regions (no page date).
- SAML 2.0 SSO: "offered on plans Pro and above", "$0.015 per SSO MAU" beyond quota. VERIFIED https://supabase.com/docs/guides/auth/enterprise-sso/auth-sso-saml. MFA exists (the page mentions `totp` in the `amr` claim); phone MFA and enforcement options NOT CHECKED.
- Postgres RLS for multi-role access: suitable, with conditions (design judgement, not a sourced fact). Put tenant_id (college) and scope (campus, programme, counsellor assignment) on every row; write policies from JWT claims; keep sensitive columns (category, PwD, income) in a separate table with stricter policies because RLS is row-level, not column-level. Test policies with pgTAP-style tests per role. Never use the service-role key in request paths.
- Alternatives (NOT CHECKED this run): AWS RDS/Aurora Postgres in ap-south-1 if colleges demand an AWS-only footprint or the Bedrock account and DB should share one VPC; Neon India region status unknown.
- Note: both Supabase and Bedrock are on AWS; running Supabase in ap-south-1 and Bedrock in ap-south-1 keeps everything in Mumbai/Hyderabad.

### B2. Claude in India

- Bedrock Claude Sonnet 5 has an India geo profile `in.anthropic.claude-sonnet-5`; source ap-south-1 routes to "ap-south-1 (Mumbai), ap-south-2 (Hyderabad)". In-Region (single region) is "No" for Mumbai on bedrock-runtime; Geo and Global "Yes". VERIFIED https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-sonnet-5.html. Other models (Opus 5.5, Sonnet 5.5, Haiku) India geo status NOT CHECKED per card; search excerpts suggest some are Global-only in Mumbai (REPORTED).
- On Bedrock "the cloud provider is the data processor" and the Anthropic first-party retention policy does not apply. VERIFIED https://platform.claude.com/docs/en/manage-claude/api-and-data-retention.
- Anthropic first-party API: `inference_geo` supports only "global" and "us"; "Workspace geo: Only "us" is currently available"; US-only costs 1.1x. VERIFIED https://platform.claude.com/docs/en/manage-claude/data-residency. So the first-party API cannot keep applicant data in India.
- Anthropic retention: conversation content "is not retained by default" except Covered Models (Fable 5.x, Mythos 5.x), which "require 30-day retention"; ZDR is enabled per organization by the account team; Batch API has 29-day retention and is not ZDR-eligible; Claude Managed Agents features are not ZDR-eligible except self-hosted. VERIFIED (same retention page). Practical rule: do not send applicant data to Covered Models.
- Agent SDK vs Messages API (design judgement): for an in-app agent that must respect per-user permissions, use the plain Messages API with tool use (or the SDK tool runner) from the backend. Each tool is a server function that runs under the calling user's identity (their JWT, so RLS applies) and returns already-masked data. The Agent SDK is built for autonomous agents with shell and file access, which is more power and more attack surface than a CRM needs. Add: tool allowlist per role, human confirmation before any write or message send, every tool call written to the audit log, sensitive-category columns never exposed to tools, minors' records excluded from AI scoring.

### B3. PWA, mobile wrapper, India devices

- Next.js has built-in `app/manifest.ts`; web push works on "iOS 16.4+ for applications installed to the home screen"; for offline caching the docs point to Serwist (Turbopack and webpack examples) and an experimental `useOffline` hook. VERIFIED https://nextjs.org/docs/app/guides/progressive-web-apps (lastUpdated 2026-11-23).
- Capacitor: "a cross-platform native runtime", "Web Native apps", current docs "Version: v9", with PWA guides. VERIFIED https://capacitorjs.com/docs. Path: PWA now, Capacitor shell later for Play Store and native push.
- Android had about 94.75% and iOS about 5.2% of India mobile OS share in Nov 2026. VERIFIED (StatCounter https://gs.statcounter.com/os-market-share/mobile/india). Design and test on low/mid Android Chrome first.
- Low-bandwidth (design judgement): small JS bundles, server-rendered lists, image compression on upload, resumable document uploads, offline draft of the application form, SMS/WhatsApp fallbacks for OTP and status.

## Items that need a lawyer (LAWYER)

1. Whether any admissions processing of under-18 prospects falls inside the Fourth Schedule education exemption (D16).
2. Retention periods per data class and the legal-hold policy (D11).
3. Aadhaar: whether a private college may collect it voluntarily at all, and how (U2).
4. UGC refund policy applicability by institution type and current session (P3).
5. Processor contract (DPA) between New Age and each college, including breach notice timing (D6, D8, C1).
6. Residency obligations for government-aided or state universities (R1).

## What this means for the build

- Consent ledger, parental-consent flow, rights portal, breach module and audit log are core tables in v1, not add-ons.
- Host Supabase in ap-south-1, logs in India, Bedrock India geo profile for AI.
- Strip the Malaysia-specific pieces (EMGS, Malaysian campuses) and replace with India items: DLT templates, anti-ragging, APAAR, UGC refunds, reservation categories.

## Not checked

CERT-In primary PDF (site timed out: NOT VISITED); DPDP Act text itself (s.8(7), s.9(3), s.10, s.16 content REPORTED); UIDAI ADV circular 18 Jul 2025; TRAI regulation text and DLT template rules; Razorpay/PayU/Cashfree PA authorisation and UPI rules; NTA CUET data access; UGC internationalisation and FRRO; GIGW 3.0 text; Supabase phone MFA and pricing beyond SSO; AWS RDS and Neon India options; Bedrock India geo status for models other than Sonnet 5; Claude Agent SDK docs (recommendation in B2 is reasoning, not a sourced fact).

```
CHECKED_AT: Fri Dec 18 10:17 AST 2026
SUBJECT: India regulatory and stack facts for an admissions CRM
CHECKED: DPDP Rules 2025 gazette copy (dpdpa.com PDF, full text grep), PIB backgrounder PDF 17 Nov 2025, dpdpa.com Fourth Schedule page, Khaitan CERT-In note, UIDAI ADV FAQ 03.11.2025, RBI PA Directions page, Meta WhatsApp pricing doc, Supabase regions and SAML docs, AWS Bedrock Sonnet 5 model card, Anthropic retention and data-residency docs, Next.js PWA guide, Capacitor docs, StatCounter India mobile OS
NOT CHECKED: see "Not checked" above
UNRESOLVED: DPDP 12-month compression status (needs egazette check); scope of education exemption (needs lawyer); CERT-In primary text (retry cert-in.org.in)
```
