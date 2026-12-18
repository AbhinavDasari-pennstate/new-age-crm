# Admissions and recruitment CRM: competitor feature research

Checked 2026-12-18 (09:55 AST start). Scope: admissions, recruitment and enrolment CRMs only.

## Plain summary
1. Our prototype is broad and ahead of the market on operations: role scoping, PDPA consent, explained melt risk, visa and pre-arrival, agents and commissions, WhatsApp 24h rule. Few competitors show all of these in one product.
2. The clear gap is real AI doing work. Since 2025 the leaders ship AI that reads applications against a rubric, extracts transcripts, flags fraud and answers prospects 24/7 by chat, SMS and voice (Element451, Slate, Salesforce, Gravyty Ivy, Meritto). Our "Ask New Age AI" is keyword matched, so it is WEAKER, not equal.
3. Second gap: applicant fraud and identity checks. California community colleges reported 31.4% of 2024 applications as fraudulent; one San Diego district reported 43% in 2025 (news, tier 2).
4. Third gap: peer chat (Unibuddy style) and anything for current students and faculty beyond the interview panel.
5. Evidence quality: most feature claims come from vendor pages (tier 1 for "what they say they ship", not proof it works well). Outcome numbers from vendors are labelled vendor-reported.

## 1. Product profiles

### Slate (Technolutions)
Who: widely used by US colleges and graduate schools; university KBs at UW Madison and NC State document their setups.
Signature features:
- Reader workflows to "assess, annotate, and rate applications" in one interface, with review forms beside the Reader, often tied to a bin. VERIFIED: https://technolutions.com/admissions/application-management
- Reader bins that mark stage and simplify assigning readers; UW Madison describes five columns of bins and lets each programme design its own review. VERIFIED (search excerpt of university KB): https://kb.wisc.edu/grad/reader-setup , https://grad.ncsu.edu/faculty-and-staff/slate/reader
- Decision release for individuals or in batches, with prerequisite checks. VERIFIED: technolutions.com page above
- Applicant Status Page as an "all-encompassing portal" with decisions, checklists and aid requirements. VERIFIED: same page
- Generative predictive text for communications and natural language querying of admissions data. VERIFIED: same page
- Summit 2025: Slate AI highlights requested content on an application (for example only maths and science courses on a transcript), and AI chat bots for SMS and web embedding. REPORTED (search excerpt of https://knowledge.technolutions.net/docs/summit-2025-executive-summary ; direct fetch returned 404 at time of check)
Weak spots: reviewers say reporting and queries take extensive training; one G2 reviewer found moving applications between bins clunky. REPORTED (G2 via search): https://www.g2.com/products/slate-by-technolutions/reviews
Fraud: no Slate fraud feature found (searched "Technolutions Slate 2025 new features AI fraud detection reader"). NOT FOUND.

### Salesforce Education Cloud (now branded Agentforce Education)
Who: universities on Salesforce; large multi-department institutions.
- Customisable applicant portal: students "complete their application in a customizable portal". VERIFIED: https://www.salesforce.com/education/recruitment-admissions-software/
- "Scoring and AI insights surface stealth applicants and likelihood to apply"; "Review all applications in one secure place". VERIFIED: same page
- Staff can "easily view and approve documents". VERIFIED: same page
- Agentforce agent answers prospect questions and registers them for tours 24/7, and can begin applications. REPORTED (Salesforce marketing via search): https://www.salesforce.com/agentforce/use-cases/education/recruitment-admissions/
- Transcript review with course equivalency selection in one place; applicants can view and edit before submitting. REPORTED (datasheet text via search; the PDF fetch returned binary only): https://www.salesforce.com/en-us/wp-content/uploads/sites/4/migrated-forms/industries/education/FY27-Q2-Education-Cloud-for-Recruitment-Admissions-Datasheet.pdf

### Element451 (Bolt agents)
Who: US colleges; positions itself as an "AI workforce" for higher ed.
- Bolt Application Reader "reviews every submission against your rubric, scores it instantly"; counsellors still decide. VERIFIED: https://element451.com/admissions-agents
- Bolt Fraud Detection "scans every application for duplicate records and falsified information"; no accuracy figures given. VERIFIED: same page
- Bolt Transcript Evaluation "extracts and structures transcript data in seconds". VERIFIED: same page
- 2025 launches: Agent Jobs (goal set, agents work toward it, with human approval checkpoints), Advanced Voice Mode ("24/7 AI-powered voice conversations" plus outbound call campaigns), identity verification for applications, Google and Outlook calendar sync. VERIFIED: https://element451.com/blog/2025-product-rewind
- Drag and drop mobile friendly application builder, reference checks for recommenders, automatic status notifications, "Assign readers". VERIFIED: https://element451.com/applications-decisions
- StudentHub: one mobile app and login with AI assistants for current students, push notifications. REPORTED (vendor and PR Newswire via search): https://element451.com/product/studenthub
- WhatsApp support added in 2025. REPORTED (search summary; not on the 2025 rewind page)

### Ellucian CRM Recruit
Who: Ellucian (Banner, Colleague) campuses; UK features for UCAS.
- Application entry and review portal, assigning staff for follow up; assessment, decision management and decision letter generation. REPORTED (Ellucian pages via search): https://www.ellucian.com/solutions/ellucian-crm-recruit , https://www.ellucian.com/resources/webinar/have-you-seen-new-recruit
- Online and in person events with mobile registration and online check in. REPORTED (Carahsoft datasheet via search): https://static.carahsoft.com/concrete/files/9017/0230/4160/Ellucian_CRM_Recruit.pdf
- UCAS integration, clearing and confirmations; ERP integration. REPORTED: Ellucian solution sheet via search
Weak spots: G2 average 2.5 of 5 across 21 reviews; "difficult to customize". REPORTED (G2 via search): https://www.g2.com/products/ellucian-crm-recruit/reviews

### Anthology Reach (now under Encoura / Element451 links)
Who: Anthology and former Campus Management customers.
- Application workflows, centralised application review, applicant portal, applicant scoring models. REPORTED (Anthology datasheets via search): https://backstage.anthology.com/sites/default/files/2025-11/Reach-Datasheet_11-25.pdf
- Microsoft Copilot built in: natural language segment and journey building, AI drafted emails, follow up suggestions; user approves all outputs. REPORTED: same datasheet, and https://www.businesswire.com/news/home/20250716388523/en
- The Reach page now redirects to encoura.org, which says "Predictive models feed directly into Element451 agents". VERIFIED: https://www.encoura.org/anthology/enrollment-and-retention/reach
Weak spots: G2 2.8 of 5 from 3 reviews citing bugs. REPORTED: https://www.g2.com/products/encoura-reach/reviews

### EAB (Enroll360, Navigate360)
Who: US universities and community colleges; EAB also sells enrolment services.
- Navigate360 Enrollment CRM: AI Assistant for staff that "Manages application queues"; "Monitor real-time yield"; "dynamic dashboards"; event invites; "Enhanced applicant portal with new self-service options". VERIFIED: https://eab.com/solutions/navigate360/enrollment-crm/
- Custom application builder that integrates with the Common App. REPORTED (EAB page via search): same domain
- Enroll360 yield analytics combining surveys with national data. REPORTED: https://eab.com/products/enroll360
- Navigate student app (iOS, Android) for current students: appointments, campus resources, hand raise, document center. REPORTED: https://apps.apple.com/ae/app/navigate-student/id950433229

### Meritto (formerly NoPaperForms)
Who: Indian and South East Asian institutions; has a Malaysia landing page (https://www.meritto.com/higher-education-crm-malaysia-int-lp-1-book-a-demo/), so it is the closest direct rival for our Malaysian context.
- Leads ranked by "interest and engagement signals", auto assignment to counsellors, payment via "integrated payment gateways, whether online or UPI", channels "email, SMS, WhatsApp, telephony, or chatbots". VERIFIED: https://www.meritto.com/ai-powered-education-crm/
- Counsellor mobile app: update leads, call, voice notes, one click email, SMS or WhatsApp. REPORTED (App Store via search): https://apps.apple.com/in/app/meritto/id1551119550
- Niaa chatbot across web, WhatsApp and Facebook; Mio AI described as an agentic layer with a voice product. REPORTED (vendor via search; not on the AI CRM page fetched)
- One G2 reviewer said AI was not yet in their product. REPORTED: https://g2.com/products/nopaperforms/reviews

### LeadSquared Education
Who: Indian and US schools and colleges, contact centre heavy teams.
- Self serve portals; "automated scoring" and a "Student Quality Score"; "a mobile app built for admissions teams on the move"; "SMS, VoIP, and call center tools"; WhatsApp integration; payment collection. VERIFIED: https://www.leadsquared.com/us/education/admission-software/
- Application attribution report showing which sources bring the strongest applicants; referral management. REPORTED (LeadSquared pages via search): https://www.leadsquared.com/us/higher-education-crm/
- No document verification or OCR described (page lists "Document Collection" only). VERIFIED absent on that page.

### Unibuddy (peer chat)
Who: UK and global universities (Edinburgh, UEA, USF Muma); UCAS partners with it.
- Prospects chat one to one with paid student ambassadors; Edinburgh routes visa, funding and admissions questions to staff because "Our students cannot help with these questions". VERIFIED: https://study.ed.ac.uk/undergraduate/student-life/chat-our-students
- Assistant (launched May 2025): AI answers routine questions, then hands off to ambassadors or staff. VERIFIED: https://thepienews.com/unibuddy-assistant-launches-ai-tool-to-boost-student-engagement/
- Vendor-reported results in the same article: UEA 62% offer to student conversion for engaged students vs 34% for others; the article gives both 30 and 300 institutions as the user count (CONFLICT inside the source).
- Ambassador tools: broadcasts, conversation management, time tracking. REPORTED (search summary)

### AI admissions assistants (Mainstay, Ivy and Ocelot)
- Mainstay (formerly AdmitHub) "Pounce" at Georgia State: randomised trial with over 7,000 admitted students; text nudges cut summer melt by 21.4% vs control (Campus Technology) and fewer than 1% of 50,000 messages needed staff. Enrolment uplift differs by source (3.9% vs 3.3 points): quote melt only. REPORTED (tier 2 press and Brookings via search): https://www.brookings.edu/articles/freezing-summer-melt-in-its-tracks-increasing-college-enrollment-with-ai/ , https://campustechnology.com/articles/2017/03/07/using-ai-chatbots-to-freeze-summer-melt-in-higher-ed.aspx
- Ivy and Ocelot (Gravyty, merged October 2025): chat, SMS, WhatsApp, email, telephony and social, 100+ languages, handoff to live staff, separate admissions and aid configurations, 30+ integrations. REPORTED (vendor via search): https://gravyty.com/blog/gravyty-launches-ivy-ocelot/ , https://ellucian.com/partners/ivyai

### Also notable
- Kira Talent: timed video and timed written assessments plus live and panel interviews, competency rubrics, sharing responses with the committee; from about USD 10,000 a year. REPORTED (listings via search): https://www.capterra.com/p/135343/Kira-Talent/reviews/
- Fraud context: California community colleges reported 31.4% of 2024 applications fraudulent; US Education Department required new identity verification for Fall 2025; tools use OTP, document checks, liveness and shared IP links. REPORTED (tier 2 news via search): https://fortune.com/2025/08/23/ghost-students-colleges-back-to-school/ , https://www.10news.com/news/local-news/almost-half-of-san-diego-community-college-districts-2025-applications-were-ghost-students

## 2. Gap table against our prototype

States: HAVE (comparable), MISSING, WEAKER (we show it but thinner than theirs), BETTER (we beat them on what their pages show).

| Feature | Who has it | Us | Why it matters | Effort |
|---|---|---|---|---|
| AI application reader (first pass score against rubric, human decides) | Element451, Slate (AI highlighting) | MISSING | Cuts reader hours; consistent first pass | L |
| Transcript and document extraction (OCR to structured grades) | Element451, Salesforce (transcript review, equivalency) | MISSING (we have manual credential check) | Our Document Check is manual; foreign credentials are our biggest queue | L |
| Fraud and identity verification on applications | Element451 (fraud agent, identity verification) | MISSING (we have OTP verify and duplicate merge only) | Fraud rings target open admissions and fee or aid flows | M |
| 24/7 AI assistant for prospects with human handoff (web, WhatsApp, SMS) | Salesforce Agentforce, Ivy and Ocelot, Meritto Niaa, Slate bots, Unibuddy Assistant | MISSING | Prospects ask at night; melt reduction evidence (Georgia State) | M |
| Voice AI (inbound and outbound calls) | Element451 Advanced Voice Mode, Meritto Mio (reported) | MISSING (we have cloud telephony logs) | Contact centre scale without headcount | L |
| Natural language querying of admissions data | Slate, Anthology (Copilot segments) | WEAKER (ours is keyword matched canned answers) | Leaders ask free questions, not a fixed list | M |
| AI drafted messages and campaign building | Slate predictive text, Anthology Copilot, Element451 Copywriter agent | MISSING | Speeds every template and campaign | S |
| Goal driven agents with approval checkpoints | Element451 Agent Jobs | MISSING | Next step after chatbots; human in the loop | L |
| Peer ambassador chat | Unibuddy | WEAKER (ambassador only as a referral source) | Vendor data says engaged students convert far more | M |
| Reader bins and configurable multi reader workflow per programme | Slate | WEAKER (committee and panel exist; no per programme bin design or reader assignment queue) | Faculty reviewers across all programmes, not only PG panels | M |
| Batch decision release with prerequisite checks | Slate | WEAKER (offers issued, batch release not shown) | Release day is one click, error checked | S |
| Recommendation letter requests | Element451 reference checks | MISSING | Required for PG and scholarships | S |
| Timed video or written assessment | Kira Talent | MISSING (we schedule live Teams interviews) | Scales interviews for high volume programmes | L |
| Counsellor mobile app | Meritto, LeadSquared | MISSING | Fairs and calls happen off desk | M |
| Student app after enrolment (current students) | EAB Navigate, Element451 StudentHub | MISSING | Owner's users include current students and professors | L |
| Applicant portal (status, tasks, offer acceptance) | Slate, Salesforce, EAB, LeadSquared | HAVE | Table stakes | done |
| Application attribution to strongest applicants | LeadSquared | HAVE (source to enrolment attribution) | Marketing ROI | done |
| Events with QR check in | Ellucian, EAB | HAVE (and it feeds lead score) | Fairs and open days | done |
| Calendar sync (Google and Outlook) | Element451 | WEAKER (MS Teams only) | Counsellor and faculty calendars | S |
| Common App or UCAS integration | EAB, Ellucian | NOT APPLICABLE for Malaysia; study portal APIs HAVE | Local feeds matter more | n/a |
| Explained yield and melt risk per applicant | EAB (yield analytics), Salesforce (likelihood to apply) | BETTER on transparency (we show reasons), WEAKER on model (ours is rules, not trained) | Counsellors act on reasons | M |
| Visa and pre arrival (EMGS, insurance, housing, pickup) | none found in pages read | BETTER | International intake in Malaysia | done |
| Agents and partners with territories and commission | none found in pages read (Meritto mentions partners only in a testimonial) | BETTER | Agent recruitment is large in SE Asia | done |
| Consent, DSR and retention (PDPA, GDPR) as a setup module | not shown on pages read | BETTER (as shown) | Regulator and trust | done |
| WhatsApp inbox with 24h window rule | Meritto, LeadSquared, Ivy, Element451 (2025) | HAVE | Primary channel in Malaysia | done |
| Role based access with field masking | Element451 Access Rules (2025) | HAVE | Agents and finance see only their slice | done |

## 3. Top 10 to build, by launch impact (boldest first)

1. **Admissions agent team with approval checkpoints**: an AI reader that scores each application against the programme rubric with cited evidence, plus a goal driven agent ("get these 200 applications complete") that drafts outreach a human approves. Matches Element451, which is the 2025 bar. L.
2. **Document and transcript AI**: OCR of transcripts and certificates into structured grades, auto suggested equivalency, highlight on the document (Slate style). Turns our manual Credential Check into review only. L.
3. **Fraud and identity layer**: ID document plus liveness at application, duplicate device and IP links, mismatch flags from document AI. M.
4. **24/7 multilingual assistant on web and WhatsApp** that answers from our programme data, books counselling slots and hands off to a counsellor with summary. M.
5. **Real natural language analytics** replacing the canned "Ask New Age AI", answers drill to the same lead lists. M.
6. **Peer ambassador chat** with AI first answers and handoff to ambassadors, and conversions tracked back to the lead record. M.
7. **Faculty reader workspace**: per programme bins, reader assignment queues, blind second read, conflict of interest (we have), across all levels not only PG. M.
8. **Counsellor mobile app** for fairs and calls (scan, call log, WhatsApp, voice notes). M.
9. **Batch decision release and recommendation letter requests**, plus Google and Outlook calendar sync. S each.
10. **Current student and professor layer** (post enrolment app: tasks, appointments, advisor contact), since the owner's users include them. L; may be a separate product phase.

## 4. Where we beat or match them
- Visa and pre arrival workflow (EMGS student pass, insurance, accommodation, pickup, orientation): not found in any competitor page read.
- Agent and partner management with territories and commission: only a passing mention at Meritto.
- Explained melt risk signals per applicant: competitors show scores ("likelihood to apply"); ours shows the reasons.
- Committee second approval on rejection and conflict of interest declaration: stronger governance than the review features described by Element451 or LeadSquared.
- Privacy and consent as a first class setup module with DSR and retention.
- Every dashboard number drills to the underlying leads; Slate reviewers complain that reports need heavy training.
- One product covering WhatsApp, payments (iPay88, Stripe), scholarships and SIS push, where several rivals need add ons.
Caveat: "not found" above means not seen on the pages read, not proven absent.

## Where competitors are stronger than us, plainly
Any rival with live AI (Element451, Salesforce, Slate) will look a generation ahead in a demo, because our AI is canned. Slate has a decade of configurable reader workflows that ours only sketches. And our current student and faculty coverage is near zero.

## Not checked
- Pricing for most vendors (only Kira listing price seen).
- Direct Ellucian and Anthology product pages (used search excerpts).
- Salesforce datasheet PDF text (fetch returned binary).
- Reddit and X user sentiment (Apify and Bright Data not loaded; out of budget).
- Unibuddy, Mainstay and Ivy outcome numbers beyond vendor and press reports.

GOAL: competitor admissions CRM research met (sources on every kept claim; some REPORTED from search excerpts) . due this session . finished 2026-12-18
COST: 32/35 searches and fetches . 1 file read . 2 runs . 0 sub-agents . workers 0 $0

CHECKED_AT: Fri Dec 18 2026 (started 09:55:10 AST)
SUBJECT: vendor pages, university KBs, G2 and press listed above
CHECKED: 17 web searches, 15 fetches (2 returned 404, 2 redirects, 1 binary PDF)
NOT CHECKED: pricing, Reddit and X sentiment, Salesforce datasheet text, Slate Summit 2025 page (404 on fetch)
UNRESOLVED: Slate SMS and web AI bots (search excerpt only; settle by opening the Summit 2025 notes); Unibuddy user count (article says 30 and 300); Element451 WhatsApp launch date
