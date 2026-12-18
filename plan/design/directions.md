# New Age: five visual directions (round 2 of 3, waiting for Abhinav's pick)

Round 2 (Fri 18 Dec) adds directions 4 and 5 from plan/design/codex-ideas.md, drawn as their author described them. Tab order on the page: 4, 5, 1, 2, 3, with the portal home of 4, 5 and 1 side by side at the top. Artifact version 1797596528-1ad2. New frames: 32 in plan/design/screens/ (d4-the-margin_* and d5-courtyard_*: myday, lead, seats at 1440; mday, portal, parent, portal-hi, parent-hi at 390; light and dark each), plus shell5_light_1440/390 and 4 phone sheets in screens/sheets/.

Artifact (private): https://claude.ai/artifact/7LbbwdTaxWEwbok2vqQJTm
Source page: plan/design/index.html
Screenshots: plan/design/screens/ (30 frames: 3 directions x 5 screens x light and dark, plus 2 shell shots and 3 phone contact sheets in screens/sheets/)
Status: every screen is design-only. No app code written. No direction chosen yet.

All three show the same story: counsellor Meera Nair at Horizon University, Pune, on Fri 18 Dec at 10:40 am, and applicant Aarav Sharma (B.Tech Computer Science, 2027 intake, Jaipur, CBSE, JEE Main 2027). Screens per direction: My Day (1440), Lead record (1440), My Day on a phone (390), applicant portal home (390), parent-led enquiry start (390).

## 1. Desk and File (boldest, lead)
Every applicant is a file moving counter to counter, the way an Indian admissions office already works. A numbered token is the place in the calling order, a violet ink stamp marks a finished stage, buff folder tabs name the tray or the file, and the stage path is a movement slip with 11 counters. The applicant sees "Your file is at counter 3 of 11"; for a minor, a parent opens the file. Type: Anek Latin headings, Mukta body (both cover Devanagari). Colour: linen desk, paper white, buff folders, stamp violet as the one action colour. Risk: it is the most unusual of the three and leans on a paper metaphor.

## 2. Admission Line
Admission as a metro line with 11 stops. My Day is a navy departure board ordered by due time, late follow-ups read as "Delayed", and each row carries a small line showing which stop the person is at. The lead record puts "Aarav is here" on a full line map; the portal says "Stop 3 of 11: Application". Type: Barlow. Colour: navy board, marigold for "now", white platforms. Risk: the dark board is a strong block on the light theme.

## 3. Campus Blue (fallback, closest to the prototype)
The prototype's own look, tidied: Plus Jakarta Sans, royal blue, navy sidebar, 12px cards (values measured from the prototype file). Pills on rows become a small dot plus text, numbers stay in the body font, KPI cards keep their soft tinted icons. Safest and fastest to build, least distinctive.

## 4. The Margin (from the outside reviewer, its author's pick to ship)
An editorial page with a narrow mulberry margin down every screen. The margin holds when to act and what changed (due times, "+17 h", dates, "2 fewer than yesterday", "12 fewer offers accepted than last round"); the reading column holds who and why, as a sentence ("Aarav Sharma. You promised a call back about the fee break-up."). A name opens its actions in place. The portal is a letter headed "Aarav's application" with a fixed "Continue: Academic details" button. The seat matrix keeps programme names frozen, figures aligned, and shades only cells with no seat left. Type: Noto Serif Devanagari for names and headlines, Noto Sans Devanagari for controls and data. Colour: mulberry #702846, blush #F5E5E9, porcelain #FCFBF8, ink #242329, eucalyptus #246B58. Named risk, handled: on a 390px phone the margin is 68px and carries only two short lines (a time and a "+2 h", or "14 दिसं", "कभी भी"); anything longer moves into the reading column. Hindi portal and parent screens are drawn to prove it.

## 5. Courtyard (from the outside reviewer, strongest first impression)
The campus drawn into the product. A pointed arch frames small two-colour drawings (peacock and terracotta on pistachio): the Horizon gate with its domed block, chhatris, verandah arches and name board; a roadster bicycle against a compound wall under a tree on a chabutra; a jaali library window with a tulsi pot; students crossing a colonnade. My Day opens with a slender sunrise over the campus skyline (dome, flag, water tank) above "Good morning, Meera.", then a white contact list with large names, round green call buttons and terracotta late times; a drawing returns when a group is cleared. The lead record shows the 11 stages as a colonnade of arches. The portal greets Aarav at the gate with a note from Meera, and puts the task beside "Then we" (what the college does next). The seat matrix uses pale green alternate rows, fill bars and terracotta only for full categories; arches retreat to the heading. Type: Baloo 2 headings, Mukta body. Colour: peacock #07594F, terracotta #B94B32, pistachio #DCEACB, limestone #F8F5EC, charcoal #24332E (late text uses a darker terracotta #A23F28 to reach AA). Named risk, handled by drawing Indian campus details by hand as SVG; each college would still need its own set.

## Notes for the build after a pick
- Rounds: directions 2/3. One more round is left before "pick one or stop".
- Directions 4 and 5 were drawn faithfully from the outside reviewer's notes at Abhinav's request, not filtered through the taste file. Numbers there sit in the body sans.
- Seat matrix data (9 programmes, 660 sanctioned, 362 allocated, 45 held, 253 open) is computed on the page from one table, so totals match rows.
- Routing suggestion: tokens and app shell to Sonnet; My Day and Lead record of the picked direction to Fable; portal and parent flow to Sonnet; review of the build against the direction to Opus.
- Not designed yet: hover, focus, empty, loading and error states; Admissions Overview; Leads list.
- plan/keep.md, plan/never.md and plan/decisions.md do not exist yet. Abhinav's pick and any loves or rejections should become their first lines, in Abhinav's words.
- Slop check: not run by the designer. Hand the screenshots to master-auditor.
