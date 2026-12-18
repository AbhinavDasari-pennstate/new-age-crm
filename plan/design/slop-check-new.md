# Slop check: new directions d4 to d7 (New Age)

1. d4 The Margin: PASS (2 low points). d5 Courtyard: PASS (2 low points). d6 Loud Type: FIX (H1 M2 L2). d7 Switchboard: FIX (H1 M2 L2).
2. Top fix: in both Codex directions the seat matrix puts the Sanctioned figure in the wrong place for every row after Gen (d6 and d7, light and dark). The fix is one function in `codex/index.html`. Owner: master-designer, or whoever the conductor names to port that file.
3. Strongest: d4 The Margin, then d7 Switchboard once its three shared fixes land.
4. For Abhinav to decide: the owner-list items listed under each direction. None of them failed a direction, as he asked.

Checker: master-auditor, oversight mode. Independent: yes (I did not make or edit any of this work). Judged on craft, 8-hour counsellor use on low-end Android, parent clarity, contrast, tap targets, Indian locale, Devanagari and dense pages. His stated preferences were set aside.

## How it was checked
- **Frames:** all 68 of 68 opened, as 12 contact sheets (5 phones to a row, desktop frames stacked or in a grid), plus 3x zooms of the small Devanagari labels.
- **My own Playwright DOM pass, at full scale, over 84 states:**
  - d4 and d5: 18 each, through the page's `NA.only` hook.
  - d6 and d7: 24 each, through the page's own style, theme and language keys at 100% zoom.
  - It measured: tap targets under 44 px; clipped or overflowing text; horizontal scroll; text contrast against the real background (including the stops of d4's 90deg margin gradient); text under 12 px; and Devanagari with letter-spacing.
- **Results across all four:**
  - Phones: 0 clipped text, 0 horizontal scroll, 0 WCAG AA text contrast failures, 0 tap targets under 44 px.
  - Desktop only: d4 and d5 sidebar links are 38 px tall; d6 top tabs are 26 px tall.
- **Source scan** of `index.html` and `codex/index.html`: 0 em dashes, 0 en dashes, 0 hits for demo, sample, synthetic, lorem, placeholder or dummy.
- **Fonts loaded:**
  - `index.html`: Noto Serif Devanagari, Noto Sans Devanagari, Baloo 2, Mukta, Anek Latin.
  - Codex: Hind, Rozha One, Teko.
- **Devanagari:** conjuncts render correctly in every Hindi frame at 3x (बच्चे, सत्यापन, शर्मा, दिस॰). Letter-spacing on the small Hindi labels in d6 and d7 did not break shaping.
- **Project lists:** `plan/never.md`, `plan/keep.md` and `plan/decisions-active.md` do not exist (ls of `plan/`), so V6 and V7 do not apply.

## d4 The Margin: PASS
`SLOP: PASS · checker master-auditor (independent: yes) · frames 16/16 · not opened: none · CRITICAL 0 · points 2`

**What is genuinely strong:** the mulberry margin carries real meaning on every screen:
- "17 h late" and "2 fewer than yesterday" on My Day;
- "Gen is full. 3 holds lapse today, 6:00 pm." on the seat matrix.

That makes the 45-cell seat matrix the most readable dense page of the four. In Noto Serif Devanagari, Hindi looks native, not translated.

**Checks:**
- The parent flow goes mobile, then DigiLocker adult check, then consent, and only then child details, with "We keep nothing about your child until you say yes" (`d4-the-margin_parent_light_390.png`).
- The seat matrix adds up in every row and in the totals: 660 sanctioned, 45 held, 362 allocated, 253 open. Category shares are 40.5 / 10 / 27 / 15 / 7.5 percent.

**Fixes (low, owner master-designer, `index.html` d4):**
1. The phone My Day margin says "+17 h", "+2 h" and "+40 min" (`d4-the-margin_mday_light_390.png`), while desktop says "17 h late". The plus reads as "in 17 hours". Use "17 h late" on the phone too.
2. The seat matrix margin note "12 fewer offers accepted than last round." sits beside MBA but names no programme (`d4-the-margin_seats_light_1440.png`). Write "MBA: 12 fewer offers accepted than last round."

**Owner-list items for Abhinav to decide:**
- The "In brief" figures (4, 11, 9 min, 23) are large semibold sans, and the 4 is red.
- Mulberry, a wine red, runs as a full-height band.
- No pills and no tracked caps.

## d5 Courtyard: PASS
`SLOP: PASS · checker master-auditor (independent: yes) · frames 16/16 · not opened: none · CRITICAL 0 · points 2`

**What is genuinely strong:** the arch works as a system, not as decoration:
- arch step markers on the 11-stage track;
- an arch window as the lead's avatar;
- the empty state "New enquiries, all answered. The courtyard is quiet until the next batch."

It has the warmest parent screen: "Then we check it within 2 working days and tell you on WhatsApp."

**Checks:**
- The parent flow has the same 4 steps and the same promise as d4.
- The seat matrix adds up, and the Filled bars match the open counts (23, 27, 41, 49, 12, 5, 33, 24, 39 = 253).

**Fixes (low, owner master-designer, `index.html` d5):**
1. In the Kavya Iyer row, "Call parent draft untouched for 3 days" reads as one phrase (`d5-courtyard_mday_light_390.png`, `d5-courtyard_myday_light_1440.png`). Write "Call her mother. The draft has sat for 3 days."
2. The arch on the portal carries "HORIZON UNIVERSITY" at 8.5 px (DOM, all 4 portal states), which nobody can read on a phone. Drop the lettering from the drawing; the name is already in the header.

**Noted, not counted:**
- In the Hindi parent and portal frames the header keeps "Horizon University" in Latin, while d4 writes होराइज़न यूनिवर्सिटी. Pick one rule.
- The My Day skyline (domes, chhatri, sun) is a generic India motif. Codex's own risk, that it reads as a school brochure, holds unless each college gets its own drawing.

**Owner-list items for Abhinav to decide:**
- Baloo 2 display figures in the My Day strip (4, 11, 9 min, 23) and in the seat header (660, 362, 45, 253).
- Terracotta figures for full categories and late times.

## d6 Loud Type: FIX
`SLOP: FIX · checker master-auditor (independent: yes) · frames 18/18 · not opened: none · CRITICAL 0 · points 5 (H1 M2 L2)`

**What is genuinely strong:** the most memorable screens of the four:
- the giant 04 beside the ringing telephone;
- the parent's "Just one task left." with one marksheet and one button.

Rozha One Devanagari headlines ("बस एक काम बाकी है।") render cleanly with the offset print.

**Fixes (owner master-designer, `codex/index.html`):**
1. **H. The Sanctioned column is misaligned on the seat matrix** (`d6-loud-type_seats_1440_light.png` and `_dark`; the same bug is in d7).
   - Only the Gen figure (48, 36, 24, 24) sits right-aligned under SANCTIONED.
   - The EWS, OBC-NCL, SC and ST figures, and the All programmes total (330), sit left-aligned about 170 px further left, so they read as part of the Category column.
   - Cause: in `matrix()`, rows after the first have no programme cell (`rowspan="5"`), so a number's position differs from row to row.
   - Fix: in `cells()`, give every number `td` a class such as `n`, style `.n{text-align:right;font-variant-numeric:tabular-nums}`, and give the footer cells the same class. Do not align by column position.
2. **M. The parent enquiry shows a number already filled in.** The form renders `<div class="row numberbox"><b>+91</b>99XXX XX204</div>` (`d6-loud-type_parent_390_light.png`).
   - A parent on a first visit sees a masked number, as if the college already had it, and there is no real input.
   - Fix: an empty `<input type="tel" inputmode="numeric" autocomplete="tel-national" placeholder="10 digit number">`, 48 px tall, as in d4 and d5.
3. **M. The Hindi seat matrix calls Held "आरक्षित"** (`matrix()`, `measures`).
   - Its columns are reservation categories, so आरक्षित reads as "reserved (quota)".
   - Fix: use "होल्ड पर" or "रोकी गई".
4. **L. Small desktop targets.** The top tabs (My Day, Leads, Seat matrix) are 26 px tall, and the Lead record key is 40x44 (DOM). Make them at least 40 px; counsellors use them all day.
5. **L. iPhone frame on an Android product.** The phone frames wear an iPhone status bar and Dynamic Island, but the users are on low-end Android. Use a plain Android status bar, or none.

**Notes:**
- The frames named 1440 and 390 are really captures at 1279x834 and 386 to 387x834 (scaled about 0.89 and 0.99). My DOM pass ran at full scale.
- Only step 1 of the 3-step parent flow is drawn, so whether consent comes before the child's details is UNRESOLVED. The lead record does say "Parent started the application and gave consent".

**Opinion:**
- The numeral and the telephone take about a third of the 1440 frame for 4 rows. Of the four, this is the direction most likely to tire someone by hour 6 of calls, which is the risk Codex named.
- The phone My Day has only a Call key, with no WhatsApp.
- The matrix gives each category its own row: 20 rows for 4 programmes here, and 45 at d4's 9 programmes.

**Owner-list items for Abhinav to decide:**
- Tracked all-caps labels throughout (MY DAY, DUE AT, PARENT VERIFICATION, TOTAL AVAILABLE, APPLICATION 0431).
- Rozha One display numerals (04, 67, 01, 02).
- Vermilion as the dominant colour (numerals, due times, asterisk).
- Offset-shadow headline text.

## d7 Switchboard: FIX
`SLOP: FIX · checker master-auditor (independent: yes) · frames 18/18 · not opened: none · CRITICAL 0 · points 5 (H1 M2 L2)`

**What is genuinely strong:** it is built for the 8-hour shift:
- one lead fills the centre with the callback reason and the last conversation, and the next leads stay in view;
- on the phone, Call, Message and Snooze are big keys under the thumb;
- the segmented capacity bars on the seat matrix carry real data;
- on the parent portal, the lit Documents key says what to do at a glance.

**Fixes (owner master-designer, `codex/index.html`):**
1. **H. The Sanctioned column is misaligned** (`d7-switchboard_seats_1440_light.png` and `_dark`). Same cause and same fix as d6 fix 1.
2. **M. The parent enquiry shows a number already filled in** (`d7-switchboard_parent_390_light.png`). Same fix as d6 fix 2.
3. **M. Hindi "आरक्षित" for Held.** Same fix as d6 fix 3.
4. **L. Decoration that encodes nothing.** The voice waveform and the dotted grid on the lead card carry no data (`d7-switchboard_myday_1440_light.png`). Replace the waveform with the length and date of the last call, or remove it.
5. **L. iPhone status bar** on the phone frames, as in d6.

**Owner-list items for Abhinav to decide:**
- Tracked all-caps labels (OVERDUE / 10:00 AM, CALLBACK REASON, LAST CONVERSATION, SANCTIONED, CALLS TODAY).
- Teko display numerals (04, 330, 233, 67, queue numbers 01 to 04, the phone number).
- Four KPI boxes above the matrix.

## Strongest (opinion)
1. **d4 The Margin.**
   - It scales best to dense pages: the 45-cell matrix with "what changed" beside it is the best dense page here.
   - It is the calmest for an 8-hour day.
   - The parent letter is the clearest parent screen of the four, and Hindi reads as editorial.
   - It has no real defects, and it is a genuine break from d1 to d3.
2. **d7 Switchboard**, after the three shared fixes. It has the best counsellor ergonomics on the phone and looks like nothing Abhinav has seen yet. Its risk is that parents may find it cold; the lit-key portal partly answers that.

**The other two:**
- d6 is the most striking, but the least sustainable for a working day and the least dense.
- d5 is the warmest for parents, but the closest to an ordinary CRM.

## Evidence
- Seat totals I recomputed from the frames:
  - d4 and d5: 660 / 45 / 362 / 253, every row reconciled.
  - d6 and d7: 330 / 30 / 233 / 67, every row reconciled.
- Sanctioned misalignment:
  - Seen in `d6-loud-type_seats_1440_light.png`, `d6-loud-type_seats_1440_dark.png`, `d7-switchboard_seats_1440_light.png` and `d7-switchboard_seats_1440_dark.png`.
  - The code that makes it is `matrix()` in `codex/index.html`: a `rowspan="5"` cell on the first row only, and `cells()` gives number cells no class of their own.
- Pre-filled number: the `numberbox` div in the Codex enquiry form holds the literal `99XXX XX204`.
- The DOM pass results for all 84 states are summarised under "How it was checked".
- 8.5 px text: the d5 portal, all 4 states.

## Opinion
- The strongest-direction ranking.
- d6 tiring by hour 6.
- d5 skyline as a generic motif.
- The WhatsApp gap on the d6 phone.
- Each is based on the frames listed above.

## Uncertainty
- How the d6 and d7 parent flows go after step 1 (not drawn).
- How each direction feels on a real low-end Android after hours of use (not run on a device).
- Abhinav's taste on the owner-list items.

## Frames judged
All of these are in `plan/design/screens/`:
- `d4-the-margin_*` (16)
- `d5-courtyard_*` (16)
- `d6-loud-type_*` (18)
- `d7-switchboard_*` (18)

The contact sheets and the DOM script are in the scratchpad: `C:\Users\abhin\AppData\Local\Temp\claude\s\294245939130\scratchpad\audit\`.

CHECKED_AT: Fri Dec 18 2026, 16:23 AST start
SUBJECT: College_admission_CRM@main (dirty: plan/design untracked), plan/design/index.html, plan/design/codex/index.html, 68 frames
CHECKED: 68 frames via 12 contact sheets and 1 zoom sheet; Playwright DOM pass over 84 states; source scans for dashes and banned words; matrix() and enquiry form code in codex/index.html; codex-ideas.md brief
NOT CHECKED: real Android device and performance; d1 to d3 (out of scope); dark-mode surface step ratios (judged by eye, not measured)
UNRESOLVED: d6 and d7 parent flow steps 2 and 3 (only step 1 is drawn; settle by drawing them)
