# Slop check: built UI foundation, d4 The Margin (New Age)

1. **PASS** (C0, 2 low points). The build matches the approved d4 frames closely, light and dark: the same palette, type, margin grid, rows, letter and seat matrix.
2. All four declared deviations are accepted. Rulings below.
3. Two optional low fixes for master-designer: straight vs curly apostrophes, and the English programme names in the Hindi seat matrix.
4. Two notes for the builder, not design faults: `next dev` returns 500 on this machine, and Next writes `apps/web/AGENTS.md` on dev start.
5. Owner-list items, as Abhinav approved them: the serif "In brief" figures with a red 4 and the full-height mulberry band. Both are present and unchanged. They are noted only and do not fail anything.

`SLOP: PASS · checker master-auditor (independent: yes) · frames 40/40 · not opened: none · CRITICAL 0 · points 2`

Checker: master-auditor, oversight mode. I did not make or edit this work. A session hook blocks writes into this worktree from the auditor session, so the conductor copies this file to `plan/design/slop-check-build.md`.

## How it was checked
- **Frames:** all 40 in `plan/design/build/` were opened in 10 contact sheets. Each was compared with the approved frames in `plan/design/screens/d4-the-margin_*`: My Day, seat matrix, phone My Day, parent, portal and portal Hindi, light and dark.
- **Scale:**
  - legible scale (0.6 to 1.0): the light-en frames, the dark-en staff, seats, portal and start frames, and all phone frames;
  - thumbnail scale (0.2 to 0.45): 7 of the 8 components frames and the 1440 Hindi and dark variants.
  
  The DOM pass below covers every state in numbers.
- **My own Playwright DOM pass** ran on the built app: the existing `.next` build, served with `scripts/start-standalone.mjs` on 127.0.0.1:3918. It covered 40 states (5 routes x 4 variants x 1440 and 390), and every route returned HTTP 200.
  - Horizontal page scroll: 0 of 40.
  - Text under 12 px: 0.
  - `text-transform: uppercase`: 0 (V2 clean).
  - Rendered em or en dashes, or the words demo, sample, synthetic, lorem, dummy or placeholder: 0.
  - Text hidden under a fixed bottom bar after scrolling to the end: 0 of 40.
  - Tap targets under 44 px:
    - 0 on phones;
    - at 1440, only the search `<input>` element (288x20). Its wrapping `<label>` is the 44 px box (`components/shell/staff-shell.tsx:138`, `h-11`), so the real hit area is 44 px.
  - Clipping: 0 real cases. The bottom-nav labels carry `truncate`, but scrollWidth equals clientWidth in every state.
  - Contrast:
    - **Dark:** 0 failures in all 20 states, measured.
    - **Light:** my script tested text against every stop of the page's margin gradient, so it wrongly scored white on mulberry as 1.00:1. I settled light mode from the tokens in `app/globals.css`:

      | Text | Surface | Ratio |
      |---|---|---|
      | ink | page | 15.06 |
      | mut | page | 6.71 |
      | mut | blush | 5.71 |
      | ok | blush | 5.20 |
      | warn | blush | 5.88 |
      | hot | blush | 6.11 |
      | tint-ink | blush | 8.30 |
      | mar-ink | mulberry | 9.75 |
      | mar-mut | mulberry | 6.99 |
      | pri-ink | mulberry | 10.09 |
      | control edge #8e7c84 | page | about 3.8 |

    - Every text pair passes AA, and the control edge passes 3:1.
  - Fonts loaded in every state: Noto Serif Devanagari and Noto Sans Devanagari.
  - Hindi `lang`: `<html>` is `en`, but each shell sets `lang` on its wrapper (`staff-shell.tsx:79`, `portal-shell.tsx:48`).
- **Source scan:** 31 changed non-image files had 0 em or en dashes. Under `apps/web` there were no demo, sample, synthetic or dummy words, apart from code comments that say "for example" and the `placeholder` prop.
- **Devanagari:** conjuncts render correctly at about 1x in every Hindi phone frame (स्नेहा रेड्डी, मोहम्मद फ़ैज़ान, काव्या अय्यर, प्रवेश, दस्तावेज़).
- **Project lists:** `plan/keep.md` was read, and every kept item is present. `plan/never.md` and `plan/decisions-active.md` do not exist in this worktree.

## Fidelity to the approved frames
- **Staff My Day, 1440, light and dark:** the same as `d4-the-margin_myday_*_1440` in layout, palette, serif names, margin times with "17 h late", the open Aarav row, In brief and Ask New Age. I found no visible difference.
- **Seat matrix, 1440, light and dark:** the same as `d4-the-margin_seats_*_1440`:
  - the same 45 category cells, shaded full cells, margin notes, total rule and All seats rule;
  - figures right-aligned in their columns;
  - the totals recompute: Gen 266 / 19 / 176; all seats 660 / 45 / 362; 253 open.
- **Phone My Day:** matches `mday` plus the search button (deviation 2). The margin now says "17 h late", so the earlier mock fix 1 has been applied.
- **Portal letter, 390, light, dark and Hindi:** word for word the same as `portal_*` and `portal-hi_*`, with one fixed primary action, "Continue: Academic details".
- **Parent start, 390:** matches `parent_*`:
  - the order is mobile, then the DigiLocker adult check, then consent, then the child's details;
  - "We keep nothing about your child until you say yes";
  - the Hindi start keeps the same four steps and the same promise.
  
  The parent flow is not misleading.
- **No approved frame:** portal and start at 1440 show a centred letter column with the phone tab bar. That is acceptable for a phone-first portal.

## Rulings on the declared deviations
1. **390 seat matrix: ACCEPT.**
   - The "N open" margin values recompute: 23 + 27 + 41 + 49 + 12 + 5 + 33 + 24 + 39 = 253.
   - The change notes under the programme names read well.
   - The table scrolls inside its own container: `tabindex=0`, `aria-label` "Seat matrix by programme and category" (Hindi label in the hi variants), and no page scroll.
   - The margin cells are sticky (DOM: `position: sticky; left: 0`), and `data-table.tsx:61-64` defines a second sticky class set. I did not scroll the table to confirm that the programme column stays frozen.
2. **Search icon button in the staff phone top bar: ACCEPT.** It is at least 44 px (0 targets under 44 in all 20 phone states), it uses the same style as the + button, and counsellors need search on the phone.
3. **Tel input 48 px vs 52 px: ACCEPT.** I measured the input element at 46 px inside its bordered field, which is above 44 and matches the gallery's phone control size.
4. **Sidebar with no group labels: ACCEPT.** The approved 1440 frames have no group labels either, and visible labels would risk tracked caps (V2). Groups are still announced to screen readers (`staff-shell.tsx:94`, `ul aria-label`).

## Points (low, optional, owner master-designer)
1. **Mixed apostrophes on screen:**
   - straight: "Aarav's application" and "Add your child's details" (`portal_*`, `start_*`);
   - curly: "Aarav’s fee breakdown", "tomorrow’s" and "I’ll" (`staff_*_390`, `portal_*`).
   
   Use the curly ’ everywhere in `app/design/content.ts`.
2. **Hindi programme names are inconsistent:**
   - the Hindi seat matrix keeps "B.Tech Computer Science" in Latin script (`seats_*-hi_*`);
   - Hindi My Day writes "बी.टेक कंप्यूटर साइंस · जयपुर" (`staff_light-hi_390`).
   
   Pick one rule for both screens. The Devanagari names match the rest of the Hindi staff app.

## Notes (no points)
- **Hindi titles:** they carry -0.025em letter-spacing (-0.9 px at 36 px, -0.675 px at 27 px). Shaping is intact at 1x, so this is not a defect. Setting `letter-spacing: normal` under `:lang(hi)` would be safer for long titles.
- **Carried mock fix 2** ("MBA: 12 fewer offers accepted than last round."): not applied. At 1440 the note sits on the MBA row, like every other note; at 390 it sits under "MBA". I no longer count it.
- **Full-page 390 seat shots:** the fixed bottom nav is painted over the B.Pharm row in `seats_*_390.png`. This is a capture artifact (the DOM check shows the last row clears the bar), but Abhinav would see a hidden row. Re-shoot those frames with the nav hidden, or as viewport shots, before showing them.
- **Copy promise for the sign-in work (R1-M5):** "Step 2 opens DigiLocker. We never see or store your Aadhaar number." The DigiLocker integration must request only what the age check needs, and must not store any Aadhaar number. Owner: master-builder, checked by master-reviewer.
- **Dev environment (builder, not design):**
  - `next dev` returned HTTP 500 on every `/design` route here: `require() of ES Module magic-string@1.5.1 ... not supported`, from `@tailwindcss/node@4.3.5` while compiling `app/globals.css`. The production start works.
  - Check the Node version against the project's engines.
  - Next 16 dev also auto-wrote `apps/web/AGENTS.md`. I deleted the copy my run created, and `git status --porcelain` was clean afterwards. Set `agentRules: false` or ignore the file.

## Taste checks
1. **References:** yes. Printed marginalia and ledger margins; an official letter.
2. **Memorable moment:** yes. The mulberry margin carries lateness and change notes, and the 390 seat matrix shows "N open" per programme.
3. **Copy names the real user, action and outcome:** yes. "Explain the fee breakdown to his father." "Continue: Academic details."
4. **Reads as this product without the logo:** yes.
5. **The three tests:** yes, yes, yes.
6. **A stranger can say what it does in 10 seconds:** yes.

## Owner-list line
The large serif "In brief" figures with a red 4, and the full-height mulberry band, are present as approved. There are no pills and no tracked caps.

CHECKED_AT: Sat Dec 19 00:27 AST 2026
SUBJECT: worktree agent-a0c4b97943adad461, branch ui-foundation @ 7b29461 (clean at 00:24)
CHECKED:
- 40 build frames and 10 of the 16 d4 mock frames (myday, seats, mday, parent, portal and portal-hi; light, plus 5 dark);
- the DOM pass over 40 states on the standalone build;
- the token contrast table from `globals.css`;
- a dash and word scan of 31 files.

NOT CHECKED:
- the mock `lead` frames (no built screen);
- `parent-hi` mock pixels (the built Hindi start was checked for step order and copy only);
- scrolling the 390 seat table to prove that the programme column stays frozen;
- whether the `.next` build is exactly 7b29461 (it matches the screenshots).

UNRESOLVED: none that affects the verdict.

GOAL: slop-check-build met (report written to scratch; the worktree write was blocked by a hook) · due not stated · finished 00:27 AST
COST: 0 searches · about 20 files read · 26 tool calls against a budget of about 15 (over: the dev server failed and the DOM pass had to be rerun on the standalone build) · 0 sub-agents · workers 0 · $0
