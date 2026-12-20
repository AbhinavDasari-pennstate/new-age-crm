# Breach tabletop drill

Blueprint 7.31, C-5; roadmap R1-M13 (acceptance e). A breach is a clock, not a surprise. This drill is run once before launch and once a year after, with the real people who would act: the college's DPO, the college's CERT-In point of contact, the owner (Abhinav) and one more person from the college's IT or admissions office. It takes about 90 minutes.

**Not yet performed.** The drill needs the college's CERT-In point of contact, whose name is entered on the onboarding checklist (Setup, Onboarding, "CERT-In contact"). Until a college has named one, this runbook and the record template (`breach-drill-record.md`) are the deliverable; the drill is not done. See `plan/followups.md` (R1-M13).

## Before

1. The project is a test project or a staging copy, never production. Seed test numbers and one test email address that belong to people in the room. Nothing real is sent: the messaging provider is the local one, or the real one with only those numbers in the profiles.
2. The college's four notice templates exist (Setup, Templates, system use "breach notice"). The SMS ones show "not registered" until the college has registered the text on the DLT portal; the drill sends the emails and records the SMS as waiting.
3. The notice wording is the college's lawyer's: the frame of the templates is the five headings the Rules require and the lawyer confirms or replaces it (`plan/followups.md`, R1-M13). Use the lawyer's text in the drill if it is ready; if not, say so in the record.
4. Print `breach-drill-record.md`, or copy it.

## The scenario

A counsellor's laptop, signed in to the CRM, was left in a taxi. It had an export of 120 enquiries open (names, masked contacts, programmes, 14 of them minors). It was noticed at 09:10. Nobody knows whether the screen was locked.

## The steps, with the clock running from "noticed"

Write the time next to each step in the record.

1. **Open the incident.** The DPO signs in with a second factor, opens Breach Register, "Open a breach", ticks "This is a drill", and enters the time it was noticed, what happened, the data categories (contact details, names and identifiers), 120 affected, 14 minors, and what was done to contain it. Check: the reference `BR-yy-nnnn` is shown, the five clocks start, and within two minutes the on-call alarm (`AuditAlertsAlarm`, for a drill the worker logs `audit.drill`) shows in the logs. Ask: did the right people get the page? If it was a real incident, the alarm must page; confirm that by the one non-drill test in `observability.md`.
2. **Tell the college (2 hours).** The DPO reports to the college (the Data Fiduciary) by phone. Record "College told" on the incident with the time and how. Check the clock turns to "sent in time" (or "sent late" and by how long).
3. **CERT-In (6 hours).** The college's CERT-In point of contact files the incident with CERT-In outside this system (the regulator's own portal or email). The DPO records "CERT-In" on the incident with the time. In the drill, the person says what they would file and where; nobody files for real.
4. **Board, first intimation (without delay).** Record "Data Protection Board, first intimation". The page shows time elapsed, never a deadline: the Rules give no number, so none is invented.
5. **The five items.** Write the notice: what happened, likely consequences, what the college has done, what the person can do, who to contact. Each at most 200 characters, English and Hindi. The page refuses an Aadhaar number typed into any of them. Read the English aloud; ask whether a parent of a 15 year old would understand it.
6. **Choose the people affected.** Add the profiles by enquiry reference, or "every live profile". Check that the count excludes anyone held for erasure, and that the minors count is shown.
7. **Send the bulk notice** in batches of up to 500. In the drill it goes to the seeded test numbers and the test email address only. Check on the incident page: how many were told, by email, by SMS, on the banner only, and how many were skipped and why. Check the portal banner as a test account holder.
8. **Board, detailed report (72 hours).** The DPO opens the incident pack (a plain-text file with the count, the data categories, the timeline of the five clocks and the log of notices). Check it names no person. Record "Board detailed report" with the time.
9. **Close.** Set the status to contained, then closed. Closed incidents take no more people.
10. **Audit.** Open Audit Log, filter by "break-glass" and by "export": the incident pack export is there, with who and when.

## After

1. Fill in the last page of the record: what was slow, what was confusing, what the person who would file for CERT-In did not have. File it with the college's DPO and in the shared drive. Rows in the record that name a gap become tasks.
2. Delete the drill incident's affected list if the test project is kept (the incident row itself stays: it is a drill and says so).
3. Next drill: one year, or after any change to the roles, the templates or the agreement.

## What the product does and does not do

- It computes the clocks and records what was sent and when. It does not file anything with CERT-In or the Board: the college does that outside the product, and the DPO records it.
- It sends the bulk notice through the same queue, templates and sender as every message, to people who have a contact on a live profile. A person held for erasure, merged away or deleted is skipped.
- A notice to a person is a legal notice, not marketing, so a withdrawn consent to be contacted does not stop it. Whether that is right is a question for the college's lawyer (`plan/followups.md`).
