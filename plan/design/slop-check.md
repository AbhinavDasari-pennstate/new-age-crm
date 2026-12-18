# Slop check: New Age, three directions (round 1)

Checker: master-auditor, oversight mode. Independent: yes (did not make or edit the work).
Checked: Fri 18 Dec 2026, 12:10 to 12:14 AST. Subject: plan/design/screens/ (32 frames) and plan/design/index.html tokens.

| Direction | Verdict | CRITICAL | Points |
|---|---|---|---|
| d1 Desk and File | PASS (one recommended fix) | 0 | 1 |
| d2 Admission Line | PASS (two recommended fixes) | 0 | 1 |
| d3 Campus Blue | FIX | 0 | 4, and taste checks 1 and 4 fail |

`SLOP: d1 PASS | d2 PASS | d3 FIX · checker master-auditor (independent: yes) · frames 32/32 · not opened: none · CRITICAL 0 · points d1 1, d2 1, d3 4`

## Owner list, all three directions (all clear)
- V1 pills on every row: clear. d1 stamps sit only on finished stages (2 of 11 per file) and never on My Day rows; d2 uses an 11-dot line; d3 uses a dot plus text.
- V2 all-caps tracked labels: clear. No `text-transform` in index.html; the only `letter-spacing` is -.01em on h1.
- V3 display fonts on numbers: clear. `.kv` (index.html:55) sets no family, so KPI numbers use the body font in all three.
- V4 heavy red: clear. `--hot` is used only on the overdue count and the late labels.
- V5 demo or synthetic notes: clear. 0 hits for demo, synthetic or sample data in index.html.
- Dashes: 0 em or en dashes in index.html.
- Indian locale: reads right. Rs 1,85,000 uses lakh grouping, +91 with a masked number, Indian names and cities, CBSE, JEE Main, DigiLocker, and Hindi and Marathi toggles on the portal.

## The designer's three questions
1. **Do the Desk and File stamps read as pills?** No. Each one is a 3px-radius rectangle, rotated -5deg, on finished stages only (d1-desk-and-file_lead_light_1440.png, counters 1 and 2). They read as a tag more than as ink, but that is a taste call, not a slop hit.
2. **Do the Campus Blue KPI cards read as a template?** Yes. Four bordered 12px cards, each with a tinted icon tile, a big number and a grey subline, is the stock SaaS dashboard row (d3-campus-blue_myday_light_1440.png, top row; the same pattern as boxed tiles at 390 in d3-campus-blue_mday_light_390.png). See d3 fix 1.
3. **Are dark surface steps near 1.25:1 enough?** Page to card is enough, but only just. Measured from tokens: d1 1.25, d2 1.27, d3 1.28 (rendered d1 pixels match: #101216 and #232730). The real failure is control edges, not surfaces. Outlined buttons and icon buttons use `--line2`, which gives 2.36:1 (d1), 2.17:1 (d2) and 2.11:1 (d3) on `--paper`, under the 3:1 floor. On the d2 board, icon buttons use `--boardLine` at 1.38:1 (dark) and 1.44:1 (light).

## Fixes

### d1 Desk and File (PASS)
1. Dark control edges (slop list: dark theme control edges under 3:1). d1-desk-and-file_myday_dark_1440.png, the Call and WhatsApp icon buttons plus Log outcome and Snooze. Change `.d1.dk --line2` from #566072 to #6A7488 (3.18:1 on --paper).

Opinion, for Abhinav to judge: in dark mode the buff folder (`--buff:#5C5023`) turns muddy olive (d1-desk-and-file_lead_dark_1440.png, header band). Text on it is fine at 6.63:1.

### d2 Admission Line (PASS)
1. Dark control edges, same as d1. Change `.d2.dk --line2` from #4C5B70 to #62728A (3.07:1). Board icon buttons: raise `--boardLine` in both themes, or give the board `.ib` a border of `--boardMut`.
2. The direction's own idea is missing on the phone. d2-admission-line_mday_light_390.png and its dark pair: My Day rows drop the 11-stop dot line, so the phone reads as a plain list. Add the dot line, or "Stop 3, Application" in `--boardMut`, under each row's action line.

### d3 Campus Blue (FIX)
1. KPI cards read as a template (slop list: generic icons on every item, the same card style everywhere). d3-campus-blue_myday_light_1440.png, top row, and the mday 390 frames. Remove the `.ic` icon tiles and the card boxes, and use one ruled strip with dividers (the d1 `.kpis` pattern), keeping Plus Jakarta and the blue.
2. A default AI colour for the AI panel (slop list: default AI colours). d3-campus-blue_myday_light_1440.png, right rail, the lavender "Ask New Age" card (`--vioW` and `--vio`). Put it on `--paper` with a 2px `--pri` left rule, and drop violet from the palette (it is also on KPI icons 3 and 4, index.html:223).
3. Cards inside cards (slop list). Same panel: the three suggestions are bordered white cards inside a tinted card. Make them plain text rows with the chat icon and a `--rule` divider.
4. Dark control edges, same as d1. Change `.d3.dk --line2` from #4A5878 to #627196 (3.08:1).

Taste checks for d3: 1 (named references) and 4 (still reads as this product without the logo) are no. Apart from the stage dots, it reads as any CRM. Fixes 1 to 3 remove the generic parts, but d3 stays the least distinctive direction, which the designer already says.

Not refuted: d3 portal dark hero text on #8196FF uses `--priInk` #0A1230 (6.78:1), not white, so it passes.

## Frames judged
- 1440 light at full size: d1, d2 and d3, myday and lead (6 frames).
- 1440 dark at 80% (composite in scratch): d1, d2 and d3, myday and lead (6 frames).
- 390, all 18 frames (mday, portal and parent, light and dark) through screens/sheets/*_phones.png. A script matched each tile pixel for pixel to its own 390 file.
- Shell: shell_light_1440.png, shell_light_390.png (comparison page only, no findings).

Not checked: hover, focus, empty, loading and error states (the designer says these are not designed yet); Overview and Leads list screens. Fixes are proposed only. The owner is master-designer.

## Re-check 1
Checked: Fri 18 Dec 2026, 12:17 to 12:22 AST, by master-auditor (independent: yes). Scope: only the fixes above, on the 20 re-shot frames plus index.html tokens. Contrast computed from the tokens.

| Direction | Verdict | Fixes landed | New problems |
|---|---|---|---|
| d1 Desk and File | PASS | 1 of 1 | none |
| d2 Admission Line | PASS | 2 of 2 | none |
| d3 Campus Blue | PASS (one recommended fix) | 4 of 4 | 1 point (side stripe, below) |

`SLOP: d1 PASS | d2 PASS | d3 PASS · checker master-auditor (independent: yes) · frames 20/20 re-shot · CRITICAL 0 · points d1 0, d2 0, d3 1`

- d1 fix 1: `.d1.dk --line2` is #6A7488 (index.html:95), 3.18:1 on --paper. Edges read in d1-desk-and-file_myday_dark_1440.png.
- d2 fix 1: `.d2.dk --line2` is #62728A (index.html:150), 3.07:1. Board icon buttons now use `--boardMut` (index.html:168, 192, 296): 8.14:1 light, 6.77:1 dark on --board. The phone header icon button on `--boardMut` (index.html:192) is correct and consistent, no issue.
- d2 fix 2: the 11-dot line with the stop name now sits under every My Day row at 390 (d2-admission-line_mday_light_390.png and its dark pair). The phone now reads as this direction.
- d3 fix 1: `kpis()` is called with no icons everywhere (index.html:475 to 591), so no `.ic` tiles render; the KPI row is one ruled strip (index.html:220 to 223), at 1440 and 390, light and dark.
- d3 fix 2: 0 hits for `vio` in index.html. The Ask panel sits on --paper with a --pri left rule.
- d3 fix 3: suggestions are plain rows with the chat icon and a --rule divider (`.sug`, index.html:239).
- d3 fix 4: `.d3.dk --line2` is #627196 (index.html:216), 3.08:1.

Designer's question, the curved left rule: yes, it is a side-stripe card tell. A coloured border-left on a 12px rounded card bends at both corners (d3-campus-blue_myday_light_1440.png, right rail, "Ask New Age"), the stock "highlighted card" look. It is a point, not CRITICAL, and it came from my own fix 2. Trivial fix, owner master-designer: delete the rule, `.d3 .askc{border-left:2px solid var(--pri)}` (index.html:238). The panel already stands apart by its heading, the chat icons and the "Ask New Age" button in the top bar. If a marker is wanted, colour the h3 with `--pri` instead.

Still open from round 1: the d3 taste note (checks 1 and 4) stands. d3 is now clean but the least distinctive of the three. That is for Abhinav to judge.

Not checked: the light frames that were not re-shot (unchanged since round 1), hover, focus, empty, loading and error states.
