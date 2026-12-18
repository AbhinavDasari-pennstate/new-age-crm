# Research: student information systems and campus portals vs our prototype

Date: 2026-12-18. Author: master-finder. Input: plan/prototype-summary.md only.

## Plain answer first
- Our prototype is a strong admissions CRM (lead to enrolled), but it stops at "Enrolled in SIS". Every incumbent below starts there. For current students, faculty and registrar staff we are MISSING almost the whole core: registration, timetable, degree audit, grades, student account and bills, holds and to-dos, advising appointments, early alerts, rosters, grade entry, attendance and records requests.
- We are BETTER than incumbents on admissions depth (yield and melt risk, WhatsApp, automations, agents, consent, granular role scoping). None of the SIS products studied leads with that.
- The opening to win is the complaints: registration that crashes or blocks with errors, clunky multi-click flows, and too many separate portals. One portal, one task inbox and an AI that actually does things would directly answer all three.
- Evidence labels: [V] = page fetched and read this run. [S] = taken from a search-result excerpt of that URL, not fetched (REPORTED). Vendor marketing is tier 1 for "what they claim", never proof it works well.

## 1. Product and portal profiles

### Workday Student (vendor SIS, cloud)
- Signature: academic planner, "Academics Hub", "Real-time progress", "Programs of study explorations", "Academic planning templates", "Academic-progress-based limits", "Advisor appointment scheduling", knowledge-base articles. [V] https://www.workday.com/en-us/products/student/advising.html
- Datasheet: drag-and-drop planning, multiple plans, register from a plan or a saved schedule; mobile app with tasks in one place. [S] https://www.workday.com/content/dam/web/en-us/documents/datasheets/datasheet-workday-student.pdf
- Students value multiple "saved schedules"; dislike that "multiple buttons had to be clicked just to add a course to a schedule and see descriptions" and that browsing all classes with descriptions is hard. [V] Carleton ITS blog, 30 May 2024, https://www.carleton.edu/its/blog/a-students-response-to-workday-registration/
- Complaints: LSU columnist, 29 Oct 2025: "Workday has a number of errors that won't allow me to add the classes"; calls it "the most pointless implementation I've experienced"; "it's not user error". [V] https://lsureveille.com/267714/opinion/opinion-i-hate-you-hate-we-all-hate-workday-the-upgrade-is-a-downgrade/
- Rollouts are long: Xavier's staged implementation runs to 2027. [S] https://www.xavier.edu/workday/overview/student

### Ellucian Banner + Ellucian Experience (vendor SIS + card portal)
- Experience is a role-based card dashboard; users see only cards relevant to them ("instructors see rosters"); institutions build custom cards. [S] https://www.educause.edu/about/corporate-participation/member-press-releases/ellucian-launches-experience-new-platform-to-simplify-campus-life
- Georgetown's GU Experience lists: "Registration and Schedule", "Student Profile", "MyDegree", "Financial Aid Information", "Faculty Grade Entry and Class List", "Grade Rosters that include email addresses" (coming soon), "Workflow tool to streamline and automate administrative processes" (coming soon), "New Announcements feature", "Adaptive cards that display based on your specific role and campus". [V] https://guexperience.georgetown.edu/
- Banner Self-Service brochure: faculty grade entry on mobile for assignment, midterm, final and incomplete grades (2019). [S] https://www.aamu.edu/about/administrative-offices/information-technology-services/support/banner-information/_documents/_banner9/brochure-learn-more-about-ellucian-banner-self-service.pdf
- Weak spot: faculty early alerts live in a separate tool. IUP tells faculty alerts are "still submitted through Advise", reached from a Course Tools card; its advising card bundles advisee export, office hours and degree evaluation. [S] https://iup.edu/myiup/update/faculty-staff-information.html

### Oracle PeopleSoft Campus Solutions (vendor SIS, Fluid UI)
- Fluid Student Homepage has 8 tiles: Academic Progress (requirements, course alerts, expected graduation, email advisors), Academic Records (grades, unofficial transcript, "Request official transcript", "Request enrollment verification", "Apply for graduation"), Financial Account (balance, payments, due dates, direct deposit, history), Financial Aid ("Accept or decline awards", disbursements, "Report outside aid"), Manage Classes (enrollment appointments, shopping cart validation, "Drop, update, swap classes", planner), My Preferences, Profile (incl. emergency contacts, privacy restrictions), Tasks ("View checklist items and complete Activity Guide tasks (To Do items)", "View holds"). [V] https://docs.oracle.com/cd/G49006_01/cs92pbr37/eng/cs/lsfn/UsingTheStudentHomepage.html
- Faculty homepage tiles include View My Schedule, Class Roster, Grade Roster. [S] https://docs.oracle.com/cd/_E91072_01/cs92pbr7/eng/cs/lsfn/concept_UnderstandingDeliveredFluidPages.html
- University-built on PeopleSoft: Stanford Axess and Penn State LionPATH (below).

### Anthology Student (vendor SIS; Anthology's site now redirects to ellucian.com/anthology, so ownership has moved)
- Claims a Student Portal to enroll, connect with offices and receive updates; financial aid self-service; native degree audit "to all users"; a faculty portal for grades, rosters and advising info. [S] https://www.anthology.com/products/enterprise-operations/student-information-and-enterprise-resources/anthology-student/capabilities (fetch 301 to blackboard.com, then 308 to https://www.ellucian.com/anthology; content NOT VISITED)
- Claremont Colleges: students request permission to enroll in closed courses through the portal and instructors review the requests in the faculty portal; only a small number of old custom features are being replicated. [S] https://www.pomona.edu/node/7893

### UC Berkeley CalCentral (university-built portal)
- Dashboard used by students "and their delegates" to enroll, update info and pay bills; My Finances shows billing, aid package by year, accept or reduce loans and work-study; required tasks on My Dashboard split into incomplete and complete. [S] https://life.berkeley.edu/intro-to-my-finances-in-calcentral/ and https://grad.berkeley.edu/news/announcements/campus/steps-to-manage-financial-aid-enrollment-and-billing-before-school-starts/
- Notable: delegate (parent or guardian) access.

### My ASU (Arizona State, university-built)
- Shows enrollment to-dos and registration holds (missing transcripts, unpaid fees, advising, immunization), My Classes with book lists, a Finances tab with charges, aid, an aid calendar and finance tasks. Pairs with eAdvisor degree tracking. [S] https://students.asu.edu/guidetomyasu and https://eadvisor.asu.edu/

### Stanford Axess (PeopleSoft based)
- Refreshed August 2022 after a ten-month project. [S] https://uit.stanford.edu/news/axess-improvements-coming-august-2022
- Enrollment crashes: "I have experienced crashes during every enrollment period"; "more of a technical difficulties lottery than anything"; waits up to an hour; university blamed "web-authentication issues"; students note all cohorts register at the same time. [V] Stanford Daily, 31 Jan 2022, https://stanforddaily.com/2022/01/31/why-does-axess-crash-during-course-enrollment/

### Penn State LionPATH (PeopleSoft based)
- Launch: interface "circa 2006", degree audit unavailable at launch, incomplete converted data; an executive said "We know it's maybe 10 years behind". [V] Onward State, 15 Sep 2016, https://onwardstate.com/2016/09/15/lionpath-executives-hear-student-concerns-but-its-not-always-that-easy
- A redesigned student interface earned "an immediate 77 percent increase in student satisfaction". [S] https://www.psu.edu/news/administration/story/focus-user-experience-enhancements-mark-three-year-anniversary-lionpath

### NUS (EduRec + uNivUS) and Monash (WES + Allocate+ + Monash app)
- NUS uNivUS app timetable syncs with EduRec; EduRec covers admissions, course registration, student financials and progression. [S] https://apps.apple.com/bj/app/univus/id1508660612
- Monash: student portal and app show classes, final assessments and Moodle due dates; app has maps; WES changes "can take up to two hours" to show in Allocate+. [S] https://www.monash.edu/learning-teaching/teachhq/moodle/moodle-setup/supporting-your-students/Student-channels-for-assessment-information
- Relevance: these are the closest regional peers to a Malaysian institution; the multi-system split (WES vs Allocate+ vs Moodle) is exactly the fragmentation we can remove.

### EAB Navigate360 (student success CRM)
- Student: "Student Engagement Hub" app, appointment scheduling, "Holds Center", "To-Dos", "Financial Planner", "Program Explorer", "Study Buddies", "Student Hand Raise", "AI Student & Prospect Knowledge Agent". Staff: "Coordinated Care Network", "Cases & Referrals", "Campaigns & Template Library", "Two-Way SMS", "Predictive Model", "AI-Powered Report Builder". Faculty: "Faculty Progress Reports". [V] https://eab.com/navigate
- Faculty early alert runs as timed progress-report campaigns; "Early alert campaigns cannot be extended". [S] https://www.sfcollege.edu/cat/instructional-design/eab-navigate-progress-reporting.html
- Vendor-reported: 225% more early alerts and 92.9% advising attendance after nudges (self-reported). [S] https://pages.eab.com/rs/732-GKV-655/images/FY25%202YR%20Tech%20Case%20Study%20Compendium-final.pdf

### Starfish (EAB, early alert)
- Faculty raise flags (concern, e.g. attendance, missing work, "No Show"), kudos (praise) and referrals (tutoring) any time, not only in survey windows; bulk comments to several students. [S] https://www.fau.edu/provost/documents/raising-flags-and-kudos-for-fau-faculty-sept2021.pdf and https://www.rit.edu/starfish/facultystaff/sending-alerts

### Degree Works (Ellucian degree audit)
- What-If audit for another major or minor; three GPA calculators (graduation, term, advice); results are estimates only. [S] https://td.usnh.edu/TDClient/60/Portal/KB/Article/4303/Degree-Works-Features and https://www.montana.edu/degreeworks/index.html

### AI campus assistants (Ivy.ai, now Gravyty "Ivy & Ocelot"; GSU Pounce)
- Ivy: 24/7 chat, text, email; SIS, LMS, CRM and aid integrations; live handoff to staff (vendor). [S] https://gravyty.com/products/university-ai-chatbot ; Purdue confirms live-agent support. [S] https://service.purdue.edu/TDClient/32/Purdue/KB/ArticleDet?ID=563
- Georgia State Pounce (texting bot, 2016 trial): treatment group had 21.4% lower summer melt and 3.9% higher enrollment; under 1% of 50,000+ student messages needed staff. [S] https://campustechnology.com/articles/2017/03/07/using-ai-chatbots-to-freeze-summer-melt-in-higher-ed.aspx

### Mobile campus apps (Modo Campus; Ready Education NOT FOUND)
- Modo: one app and portal pulling SIS, LMS, advising and payments so students see schedules, grades and aid "without switching platforms or reauthenticating"; push, in-app banners, audience targeting; scheduled sends are premium. [S] https://modolabs.com/modocampus/ and https://go.modolabs.com/hubfs/Modo%20Communicate%20Overview%20+%20Comparison%20(4).pdf
- Ready Education: NOT FOUND (searched: "Modo Campus mobile app or Ready Education campus app features students push notifications", WebSearch, 2026-12-18).

### LMS link (Canvas grade passback)
- Common pattern: Canvas pushes final grades to the SIS, then faculty still log into the SIS to approve rosters; pitfalls are muted assignments and ungraded items counted as zero. [S] https://servicedesk.uwgb.edu/TDClient/33/Portal/KB/PrintArticle?ID=1919 and https://www.una.edu/registrar/docs/faculty-resources/Grade%20Reporting%20Via%20Canvas.pdf

### Attendance
- FIU Check-In: students scan room QR codes, data flows to Canvas and is graded automatically; faculty record excused absences. [S] https://attendance.fiu.edu/docs/Faculty%20Guide.pdf
- ASEE study (37 students): over 80% found QR check-in easy; 70% under ten seconds. [S] https://peer.asee.org/automated-qr-code-attendance-tracking-system-for-efficient-classroom-management

## 2. Gap table vs our prototype

Status: HAVE, MISSING, WEAKER (partial), BETTER (we beat incumbents). Effort: S (days), M (1 to 3 weeks), L (a month or more, or needs an SIS core).

| Feature | Role | Who has it | Us | Why it matters | Effort |
|---|---|---|---|---|---|
| Course search, shopping cart, add/drop/swap | Student | PeopleSoft, Workday, Banner, all portals | MISSING | Core job of every SIS; biggest complaint area | L |
| Saved schedules and academic planner | Student | Workday, PeopleSoft planner | MISSING | Students praise saved schedules (Carleton) | M |
| Load-safe registration (queued time slots, clear error reasons) | Student | Nobody does it well (Axess, LSU) | MISSING | Crashes and unexplained errors are top pain | L |
| Timetable / calendar of classes and assessments | Student, Faculty | NUS uNivUS, Monash app, PeopleSoft | MISSING | Daily use, drives app opens | M |
| Degree audit, what-if, GPA calculators | Student, Advisor | Degree Works, Anthology, PeopleSoft, ASU eAdvisor | MISSING | Prevents wrong courses and late graduation | L |
| Grades and unofficial transcript | Student | All SIS | MISSING | Most visited page after registration | M |
| Records requests: official transcript, enrollment letter, apply to graduate | Student, Staff | PeopleSoft Academic Records | MISSING | Removes office queues and email | M |
| Student account: balance, bills, due dates, payment history | Student, Finance | PeopleSoft, CalCentral, My ASU | WEAKER (we only take application fees, deposits, refunds) | Unpaid fees cause holds | M |
| Financial aid: accept/decline awards, disbursement, report outside aid | Student, Finance | PeopleSoft, CalCentral | WEAKER (scholarship budgets and recommendations only) | Aid tasks gate disbursement (CalCentral) | M |
| Holds with plain reason and how to clear | Student, Staff | PeopleSoft Tasks, My ASU, Navigate Holds Center | MISSING | Holds block registration | S |
| One to-do inbox across all systems | All | PeopleSoft Tasks, CalCentral, Workday mobile | WEAKER (My Day exists for CRM staff; applicant portal has status) | 47% missed a deadline (Pathify, vendor) | S |
| Advising appointments and office hours booking | Student, Faculty | Workday, Navigate360, Ellucian Advise | WEAKER (we schedule admission interviews only) | Core advising job | M |
| Advisor notes, at-risk flags, advisee list | Faculty, Advisor | Workday, Navigate360, Experience card | MISSING | Advisors need one student view | M |
| Early alerts, progress reports, kudos, referrals | Faculty, Staff | Starfish, Navigate360 | MISSING (melt risk exists pre-enrolment only) | Retention; extends our melt model to current students | M |
| Coordinated care network and cases | Staff | Navigate360 | MISSING | Routes wellbeing and academic cases | M |
| Class rosters with contact info | Faculty | PeopleSoft, Banner, GU Experience | MISSING | Daily faculty job | S |
| Grade entry (midterm, final, incomplete) | Faculty | Banner, PeopleSoft, Anthology | MISSING | Registrar deadline task | M |
| LMS grade passback with one-click approve | Faculty | Canvas plus Banner or PeopleSoft (two steps today) | MISSING | Removes double entry | M |
| Attendance (QR check-in) | Faculty, Student | FIU Check-In, Blackboard Attendance | MISSING (we have QR check-in for open days) | Reuse of existing QR code | S |
| Permission to enroll / closed-class requests | Student, Faculty | Anthology (Claremont) | MISSING | Common approval flow | S |
| Staff workflow approvals (overrides, exceptions, forms) | Staff | GU Experience (coming), Workday | WEAKER (committee approvals in admissions only) | Staff time sink | M |
| Profile, emergency contacts, privacy restriction | Student | PeopleSoft Profile | WEAKER (applicant data only) | Compliance and safety | S |
| Delegate / parent access | Student, Parent | CalCentral delegates | MISSING | Common in finance flows | M |
| Role-based adaptive dashboard | All | Ellucian Experience cards | HAVE (16 roles, ~40 perms, scoping, masking) | Foundation is in place | S |
| Announcements and targeted push | All | Modo, GU Experience | WEAKER (WhatsApp, email, SMS to leads; no student push) | Reach students where they are | M |
| Native mobile app | All | Modo, Workday mobile, uNivUS, Navigate app | MISSING | Students expect it | L |
| AI assistant that answers and acts, with live handoff | All | Ivy, Navigate AI agent, Pounce | WEAKER (canned keyword answers) | Big lever: Pounce 21.4% melt cut | M |
| Admissions CRM: leads, journeys, WhatsApp, campaigns, agents | Staff | Navigate (prospect portal), Ellucian CRM (separate products) | BETTER | Our moat; most SIS buyers bolt this on | done |
| Yield and melt risk with explained signals | Staff | Navigate predictive model | BETTER (explained per student) | Rare and evidence-backed | done |
| Consent, DSR, audit log, field masking | Staff | Partial in all | BETTER (PDPA/GDPR built in) | Trust and procurement | done |
| Visa and pre-arrival (EMGS) | Staff, Intl student | None of the studied SIS | BETTER | Local edge for Malaysia | done |

## 3. Top 10 missing features ranked by impact (boldest first)

1. **AI campus agent that acts, not just answers.** Grounded in the student's record; can book an advisor, explain and clear a hold, swap a class, start a transcript request, with live handoff to the right office. Basis: Pounce (21.4% lower melt, under 1% needed staff), Navigate's AI agent, Ivy handoff. Replaces our canned "Ask New Age AI". M.
2. **One task and holds inbox for every role.** Students: holds, to-dos, deadlines; faculty: grades due, alerts to answer, approvals; staff: approval queue. Every item says why and what to do. Basis: PeopleSoft Tasks tile, CalCentral dashboard, Pathify 47% missed-deadline stat (vendor survey). S.
3. **Registration that never crashes and never says "error" without a reason.** Queued slots, saved schedules, pre-check of holds and prerequisites before the window opens. Basis: Axess crashes, LSU add errors, Carleton saved-schedule praise. L.
4. **Degree audit with what-if and GPA planner,** linked to registration so a plan becomes a schedule in one click. Basis: Degree Works, Workday planner, LionPATH backlash when audit was missing. L.
5. **Student lifecycle risk (retention), extending our melt model.** Faculty progress reports, flags and kudos, referrals and cases feed the same explained risk score after enrolment. Basis: Starfish, Navigate360. M.
6. **Faculty workspace:** rosters, timetable, QR attendance, grade entry with LMS passback and one-tap approve. Basis: Banner and PeopleSoft grade rosters, Canvas passback two-step, FIU Check-In. M.
7. **Advising and office hours booking** with advisor notes and advisee list. Basis: Workday, Navigate360, Ellucian Advise at Kean and IUP. M.
8. **Student finance:** statement, bills, instalment plans, aid accept/decline, disbursement status, linked to finance holds. Basis: PeopleSoft Financial Account and Aid tiles, CalCentral My Finances. M.
9. **Mobile app with timetable, push, campus map and announcements.** Basis: Modo, uNivUS, Monash app. L.
10. **Records self-service and staff workflows:** transcript and enrolment letters, graduation application, permission-to-enrol requests, approvals with audit trail. Basis: PeopleSoft Academic Records, Anthology at Claremont, GU Experience workflow tool. M.

## 4. Recurring complaints about incumbents and how we beat them

| Complaint | Evidence | How a new portal wins |
|---|---|---|
| Registration crashes under load | Axess: "crashes during every enrollment period", waits up to an hour, all cohorts at once (Stanford Daily, 2022) [V] | Queued, staggered windows; build the cart early; load-test the peak |
| Errors that block adding classes with no clear cause | LSU: "a number of errors that won't allow me to add the classes" (2025) [V] | Every block shows the reason and the fix (hold, prerequisite, clash, full) plus a one-tap path |
| Clunky, too many clicks, hard to browse | Carleton: "multiple buttons had to be clicked" (2024) [V]; LionPATH "circa 2006" (2016) [V] | One-page course search with descriptions inline; measure clicks per task |
| Too many portals and logins | Pathify survey: 47% missed a deadline, three-quarters want one platform, only 12% prefer separate systems; 57% say digital experience causes stress at least "sometimes" (vendor survey, Dec 2025) [V via visionmonday.com]; Monash splits WES, Allocate+ and Moodle with up to 2 hours of lag [S] | One portal, one sign-in (we already have Entra ID SSO), one inbox; admissions to alumni in one record |
| Forced relearning and missing features after migration | LionPATH degree audit missing at launch [V]; LSU "relearn a new website" [V]; Claremont replicates only a few custom features [S] | Ship parity before cutover; in-app guided tasks instead of training videos |
| Faculty double work across tools | Grades pushed from Canvas must still be approved in the SIS [S]; IUP alerts still go through separate Advise [S] | Faculty do grades, attendance and alerts in one place; passback with approve in the same screen |
| Fixed alert windows | Navigate: "Early alert campaigns cannot be extended" [S] | Alerts and kudos any time, plus nudges at set points |

Where we are weaker than rivals: we have no SIS core at all (records, registration, grades, billing ledger). Matching Workday or PeopleSoft breadth is a multi-year build. A realistic path is a portal and success layer on top of an existing SIS (the prototype already pushes to an SIS), the way Experience, Modo and Navigate sit over Banner or PeopleSoft. That is a decision for Abhinav, not settled here.

## Not checked
- Reddit at depth: only one thread surfaced (r/UAFS, via a mirror domain), not opened; Bright Data and Apify were not used. Student newspapers stood in.
- G2 reviews for Workday Student: fetch returned 403 (NOT VISITED).
- Anthology capabilities page: redirect chain to ellucian.com/anthology, not fetched.
- MIT, Georgia Tech portals: not searched (budget).
- Faculty recommendation letters: not searched.
- Wellbeing features (counselling booking, crisis lines) beyond Navigate's care network: not searched.

GOAL: competitor feature research met (UNRESOLVED gaps listed above) · due this session · finished Fri Dec 18 09:59 AST 2026
COST: 36/35 searches and fetches (1 over) · 1 file read · 1 command run · 0 sub-agents · workers 0 $0

CHECKED_AT: Fri Dec 18 09:55:26 AST 2026 (start); written 09:59 AST
SUBJECT: public vendor docs, university pages, student newspapers (URLs inline)
CHECKED: 21 WebSearch queries, 15 WebFetch calls (4 failed: 2 redirects, 2 x 403) ([V] items above)
NOT CHECKED: see list above
UNRESOLVED: Ready Education features (NOT FOUND, one query); Pathify sample size 1,010 seen only in a search excerpt of an EDUCAUSE page that returned 403; vendor outcome numbers (EAB, Ivy) are self-reported
