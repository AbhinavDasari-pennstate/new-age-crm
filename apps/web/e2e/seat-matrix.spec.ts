import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";
import { expectFits, lookWhenShooting, shot } from "./support/look";
import { COLLEGE, ENGLISH, LAST_YEAR, meritStateNow, PHYSICS, seedMeritSeats, signInMerit } from "./support/merit";

test.beforeEach(resetBackend);

const PAGE = "/staff/seat-matrix";
const pick = (page: Page, name: string) => page.locator(`select[name="${name}"]`);
const box = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const programmePage = (id: string) => `${PAGE}/${id}`;
const row = (page: Page, name: string) => page.getByRole("row").filter({ hasText: name });

// No word about a category may reach somebody who reads totals only, in either language, in the page the server sends.
// Whole words only: the Hindi name of BSc has the letters of SC inside it.
const CATEGORY_WORDS = [/categor/i, /\bEWS\b/, /\bOBC\b/, /\bSC\b/, /\bST\b/, /General/, /श्रेणी/, /सामान्य/, /(?<![\p{L}\p{M}])ओबीसी/u, /(?<![\p{L}\p{M}])एससी/u, /(?<![\p{L}\p{M}])एसटी/u];

test("the director reads what is left, by category, and opens a programme", async ({ page }, info) => {
  await seedMeritSeats(COLLEGE);
  await signInAndEnrol(page, "director@college.test");
  await page.goto(PAGE);
  await expect(page.getByRole("heading", { level: 1, name: "Seat Matrix" }).first()).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "OBC" })).toBeVisible();
  // 25 general seats (20 ordinary and 5 women) with 10 taken, 12 OBC, 6 SC, 2 ST all taken, and 5 management: 50 seats, 12 taken.
  await expect(row(page, "BSc Physics").getByRole("cell")).toContainText(["38 left", "30", "20", "12", "12", "6", "6", "2", "0", "50", "38"]);
  await expect(row(page, "BSc Physics")).toContainText("Published 3 Jan");
  await expect(row(page, "MA English")).toContainText("No list yet");
  await expect(page.getByText("Taken: seats held by an offer or confirmed. Left: all the others.")).toBeVisible();
  await expect(page.getByText("Publishing a merit list does not by itself take a seat.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "In brief" })).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "seat-matrix-director");
  await page.getByRole("link", { name: "BSc Physics" }).click();
  await expect(page).toHaveURL(new RegExp(`${programmePage(PHYSICS)}`));
  await expect(page.getByText("8 taken, 3 of them held by an offer, 12 left")).toBeVisible();
});

test("right after a list is published, with no offer yet, every seat reads as left and the page says why", async ({ page }, info) => {
  await seedMeritSeats({ ...COLLEGE, allotted: [] });
  await signInAndEnrol(page, "director@college.test");
  await page.goto(PAGE);
  await expect(row(page, "BSc Physics")).toContainText("50 left");
  await expect(row(page, "BSc Physics")).toContainText("Published 3 Jan");
  await expect(page.getByText("Publishing a merit list does not by itself take a seat.")).toBeVisible();
  await lookWhenShooting(page, info, "seat-matrix-published-no-offers");
  // A seat promised on the list cannot be removed, though none is taken: the box that was lowered is marked.
  await page.goto(programmePage(PHYSICS));
  await expect(page.getByText("0 taken, 20 left")).toBeVisible();
  await block(page, "General").getByLabel("Ordinary seats").fill("7");
  await page.getByRole("button", { name: "Save the seats" }).click();
  await expect(page.getByRole("status")).toHaveText("Fewer than the seats taken and those promised on a published list. Merit Lists shows how many are promised. Nothing was changed.");
  await expect(block(page, "General").getByLabel("Ordinary seats")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator('input[aria-invalid="true"]')).toHaveCount(1);
  await lookWhenShooting(page, info, "programme-below-promised");
});

test("the merit officer sees and changes only their own programme", async ({ page }) => {
  await seedMeritSeats(COLLEGE);
  await signInMerit(page);
  await page.goto(PAGE);
  await expect(page.getByRole("link", { name: "BSc Physics" })).toBeVisible();
  await expect(page.getByText("MA English")).toHaveCount(0);
  await page.goto(programmePage(ENGLISH));
  await expect(page.getByRole("status")).toHaveText("You cannot open this programme's seats and rules.");
  await expect(page.getByRole("button", { name: "Save the seats" })).toHaveCount(0);
});

test("a merit officer with no programme is told so", async ({ page }) => {
  await seedMeritSeats({ ...COLLEGE, mine: [] });
  await signInMerit(page);
  await page.goto(PAGE);
  await expect(page.getByRole("status")).toHaveText("No programme is assigned to you yet.");
});

test("the leadership viewer reads totals, and no category word is in the page", async ({ page }, info) => {
  await seedMeritSeats(COLLEGE);
  await signInAndEnrol(page, "viewer@college.test");
  await page.goto(PAGE);
  await expect(row(page, "BSc Physics").getByRole("cell")).toContainText(["38 left", "50", "12", "38"]);
  await expect(page.getByRole("columnheader", { name: "Taken" })).toBeVisible();
  await expect(page.getByRole("link", { name: "BSc Physics" })).toHaveCount(0);
  await expect(page.getByText("Categories with seats left")).toHaveCount(0);
  for (const lang of ["en", "hi"]) {
    await page.goto(`${PAGE}?lang=${lang}`);
    const source = await page.content();
    for (const word of CATEGORY_WORDS) expect(source, `${word} in the ${lang} page`).not.toMatch(word);
  }
  await page.goto(`${PAGE}?lang=en`);
  await expectAccessible(page);
  await lookWhenShooting(page, info, "seat-matrix-leader");
  await page.goto(programmePage(PHYSICS));
  await expect(page.getByRole("status")).toHaveText("You cannot open this programme's seats and rules.");
  expect(await page.content()).not.toMatch(/Ordinary seats|\bOBC\b/);
});

test("an administrator sees the seats by category and what is left for the programme only", async ({ page }, info) => {
  await seedMeritSeats(COLLEGE);
  await signInAndEnrol(page);
  await page.goto(PAGE);
  // The margin and the programme's own column, and none beside a category.
  await expect(page.getByRole("columnheader", { name: "Left" })).toHaveCount(2);
  await expect(row(page, "BSc Physics").getByRole("cell")).toContainText(["38 left", "30", "12", "6", "2", "50", "38"]);
  await expect(page.getByText("Categories with seats left")).toHaveCount(0);
  await expectAccessible(page);
  await lookWhenShooting(page, info, "seat-matrix-admin");
  // In what the server sends: on the matrix the only "left" figures are the one of each programme and their sum, and the programme page has neither.
  for (const lang of ["en", "hi"]) {
    await page.goto(`${PAGE}?lang=${lang}`);
    const matrix = await page.content();
    expect([...new Set([...matrix.matchAll(lang === "en" ? /(\d+) (?:left|taken)/g : /(\d+) (?:खाली|भरी)/g)].map((m) => m[1]))].sort()).toEqual(["10", "38", "48"]);
    expect(matrix).not.toMatch(/\d+ (taken|भरी)/);
    await page.goto(`${programmePage(PHYSICS)}?lang=${lang}`);
    expect(await page.content()).not.toMatch(/\d+ (taken|left|भरी|खाली)/);
  }
});

test("a counsellor is turned away", async ({ page }, info) => {
  await seedMeritSeats(COLLEGE);
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto(PAGE);
  await expect(page.getByRole("status")).toHaveText("You cannot open the Seat Matrix.");
  await expect(page.getByText("BSc Physics")).toHaveCount(0);
  await expectAccessible(page);
  await lookWhenShooting(page, info, "seat-matrix-refused");
  await page.goto(programmePage(PHYSICS));
  await expect(page.getByRole("status")).toHaveText("You cannot open this programme's seats and rules.");
});

test("with no seats set yet, the ones who can are shown the way", async ({ page }, info) => {
  await signInAndEnrol(page);
  await page.goto(PAGE);
  await expect(page.getByText("No seats are set yet.")).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "seat-matrix-empty");
  await page.getByRole("link", { name: "Set the seats of BSc Physics" }).click();
  await expect(page).toHaveURL(new RegExp(programmePage(PHYSICS)));
});

test("an intake can be picked when there is more than one", async ({ page }) => {
  await seedMeritSeats({ intakes: [LAST_YEAR] });
  await seedMeritSeats({ intakes: [LAST_YEAR], seats: [{ programme: PHYSICS, category: "gen", sanctioned: 7 }] });
  await seedMeritSeats({ intakes: [{ id: "44444444-4444-4444-8444-000000000001", academic_year: "2027-28", opens_on: "2026-12-01", closes_on: "2027-06-30" }, LAST_YEAR] });
  await signInAndEnrol(page);
  await page.goto(PAGE);
  await expect(page.getByText("No seats are set yet.")).toBeVisible();
  await page.getByLabel("Intake").selectOption({ label: "2026-27" });
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(new RegExp(`intake=${LAST_YEAR.id}`));
  await expect(row(page, "BSc Physics").getByRole("cell")).toContainText(["7 left"]);
});

const block = (page: Page, category: string) => page.getByRole("group", { name: category });

test("an administrator sets seats and rules without JavaScript", async ({ browser }, info) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: info.project.use.viewport });
  const page = await context.newPage();
  await signInAndEnrol(page);
  await page.goto(programmePage(PHYSICS));
  await block(page, "General").getByLabel("Ordinary seats").fill("30");
  await block(page, "General").getByLabel("Women").fill("4");
  await block(page, "SC").getByLabel("Ordinary seats").fill("6");
  await page.getByRole("button", { name: "Save the seats" }).click();
  await expect(page.getByRole("status")).toHaveText("Seats saved.");
  await expect(block(page, "General").getByLabel("Ordinary seats")).toHaveValue("30");
  const seats = (await meritStateNow()).seats;
  // Only the boxes that were changed are written.
  expect(seats).toHaveLength(3);
  expect(seats.find((s) => s.category === "gen" && s.horizontal === "women")?.sanctioned).toBe(4);

  // Another quota is its own grid and its own save.
  await page.getByRole("link", { name: "NRI" }).click();
  await expect(block(page, "General").getByLabel("Ordinary seats")).toHaveValue("");
  await block(page, "General").getByLabel("Ordinary seats").fill("3");
  await page.getByRole("button", { name: "Save the seats" }).click();
  await expect(page.getByRole("status")).toHaveText("Seats saved.");
  expect((await meritStateNow()).seats.filter((s) => s.quota === "nri")).toHaveLength(1);

  await expect(page.getByText("Set the rules")).toBeVisible();
  await expect(page.getByText("Change the rules")).toHaveCount(0);
  await box(page, "Class 12 marks").fill("40");
  await box(page, "Entrance score").fill("60");
  await box(page, "Highest possible entrance score").fill("800");
  await pick(page, "tie_1").selectOption("class_12");
  await pick(page, "tie_2").selectOption("older");
  await pick(page, "from_1").selectOption("st");
  await pick(page, "to_1").selectOption("sc");
  await page.getByRole("button", { name: "Save the rules" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved as a new version. A draft merit list made earlier must be made again.");
  // Said beside the rules, where the person is brought back to, not at the top of the page.
  await expect(page).toHaveURL(/#rules$/);
  await expect(page.locator("#rules").getByRole("status")).toBeInViewport();
  await expect(page.getByText("Merit score out of 100: Class 12 marks 40, entrance score 60 (out of 800).")).toBeVisible();
  await expect(page.getByText("Version 1, saved by admin")).toBeVisible();
  expect((await meritStateNow()).versions.map((v) => v.version)).toEqual([1]);
  await context.close();
});

test("a wrong sum of weights is said beside the field, and what was typed is kept", async ({ page }, info) => {
  await signInAndEnrol(page);
  await page.goto(programmePage(PHYSICS));
  await box(page, "Class 12 marks").fill("40");
  await box(page, "Entrance score").fill("50");
  await box(page, "Highest possible entrance score").fill("800");
  await pick(page, "tie_1").selectOption("older");
  await page.getByRole("button", { name: "Save the rules" }).click();
  await expect(page.getByText("The weights must add up to 100.")).toBeVisible();
  await expect(page).toHaveURL(/#rules$/);
  await expect(page.locator("#rules").getByRole("status")).toBeInViewport();
  await expect(box(page, "Class 12 marks")).toHaveValue("40");
  await expect(box(page, "Entrance score")).toHaveValue("50");
  await expect(pick(page, "tie_1")).toHaveValue("older");
  await expect(box(page, "Class 12 marks")).toHaveAttribute("aria-invalid", "true");
  await expect(box(page, "Class 12 marks")).toHaveAccessibleDescription("The weights must add up to 100.");
  expect((await meritStateNow()).versions).toHaveLength(0);
  expect(page.url()).not.toContain("older%20applicant");
  await expectAccessible(page);
  await lookWhenShooting(page, info, "programme-weights-refused");
});

test("somebody else's newer rules are not overwritten", async ({ page }) => {
  const rules = { weights: { class_12: 100 }, tie_breaks: [], conversions: [] };
  await signInAndEnrol(page);
  await page.goto(programmePage(PHYSICS));
  await seedMeritSeats({ rules: [{ programme: PHYSICS, rules }] });
  await box(page, "Class 10 marks").fill("100");
  await page.getByRole("button", { name: "Save the rules" }).click();
  await expect(page.getByRole("status")).toHaveText("Somebody else saved the rules since you opened this page. Read them above, then save again.");
  await expect(box(page, "Class 10 marks")).toHaveValue("100");
  await expect(page.getByText("Merit score out of 100: Class 12 marks 100.")).toBeVisible();
  await page.getByRole("button", { name: "Save the rules" }).click();
  await expect(page.getByRole("status")).toContainText("Saved as a new version.");
});

test("fewer seats than are taken or promised are refused, in words for who asks", async ({ page }, info) => {
  await seedMeritSeats(COLLEGE);
  await signInAndEnrol(page);
  await page.goto(programmePage(PHYSICS));
  await block(page, "OBC").getByLabel("Ordinary seats").fill("11");
  await page.getByRole("button", { name: "Save the seats" }).click();
  const words = "A list for these seats is published or a seat has been offered, so you can add seats here but not take any away. Ask the director.";
  await expect(page.getByRole("status")).toHaveText(words);
  await expect(block(page, "OBC").getByLabel("Ordinary seats")).toHaveValue("11");
  // The box at fault is marked and read with the words; no other is.
  await expect(block(page, "OBC").getByLabel("Ordinary seats")).toHaveAttribute("aria-invalid", "true");
  await expect(block(page, "OBC").getByLabel("Ordinary seats")).toHaveAccessibleDescription(words);
  await expect(page.locator('input[aria-invalid="true"]')).toHaveCount(1);
  await lookWhenShooting(page, info, "programme-below-admin");
  await page.context().clearCookies();
  await signInAndEnrol(page, "director@college.test");
  await page.goto(programmePage(PHYSICS));
  await block(page, "General").getByLabel("Ordinary seats").fill("7");
  await page.getByRole("button", { name: "Save the seats" }).click();
  await expect(page.getByRole("status")).toHaveText("Fewer than the seats taken and those promised on a published list. Merit Lists shows how many are promised. Nothing was changed.");
  await expect(block(page, "General").getByLabel("Ordinary seats")).toHaveAccessibleDescription(/^Fewer than the seats taken and those promised on a published list\..* taken, .* left$/);
  await expect(page.locator('input[aria-invalid="true"]')).toHaveCount(1);
  await lookWhenShooting(page, info, "programme-below-director");
});

const OPENED = { seats: [{ programme: PHYSICS, category: "obc_ncl", sanctioned: 10 }, { programme: PHYSICS, category: "ews", sanctioned: 5 }] };
/** The ordinary seats of each category. */
const seatsNow = async () => Object.fromEntries((await meritStateNow()).seats.filter((s) => s.horizontal === "none").map((s) => [s.category, s.sanctioned]));

// Two people hold the same quota's page open. What one of them did not touch is left as the other saved it.
test("a page opened earlier does not undo another person's seat numbers", async ({ page, browser }, info) => {
  await seedMeritSeats(OPENED);
  await signInAndEnrol(page);
  await page.goto(programmePage(PHYSICS));
  const context = await browser.newContext({ viewport: info.project.use.viewport });
  const other = await context.newPage();
  await signInAndEnrol(other, "director@college.test");
  await other.goto(programmePage(PHYSICS));

  await block(other, "OBC").getByLabel("Ordinary seats").fill("15");
  await other.getByRole("button", { name: "Save the seats" }).click();
  await expect(other.getByRole("status")).toHaveText("Seats saved.");
  await block(page, "EWS").getByLabel("Ordinary seats").fill("6");
  await page.getByRole("button", { name: "Save the seats" }).click();
  await expect(page.getByRole("status")).toHaveText("Seats saved.");
  expect(await seatsNow()).toMatchObject({ obc_ncl: 15, ews: 6 });
  await context.close();
});

test("a refused form, put right and sent again, still sends only what was changed", async ({ page, browser }, info) => {
  await seedMeritSeats(OPENED);
  await signInAndEnrol(page);
  await page.goto(programmePage(PHYSICS));
  await block(page, "EWS").getByLabel("Ordinary seats").fill("10001");
  await page.getByRole("button", { name: "Save the seats" }).click();
  await expect(page.getByText("Use whole numbers from 0 to 10,000. Nothing was changed.")).toBeVisible();

  const context = await browser.newContext({ viewport: info.project.use.viewport });
  const other = await context.newPage();
  await signInAndEnrol(other, "director@college.test");
  await other.goto(programmePage(PHYSICS));
  await block(other, "OBC").getByLabel("Ordinary seats").fill("15");
  await other.getByRole("button", { name: "Save the seats" }).click();
  await expect(other.getByRole("status")).toHaveText("Seats saved.");

  await block(page, "EWS").getByLabel("Ordinary seats").fill("6");
  await page.getByRole("button", { name: "Save the seats" }).click();
  await expect(page.getByRole("status")).toHaveText("Seats saved.");
  expect(await seatsNow()).toMatchObject({ obc_ncl: 15, ews: 6 });
  await context.close();
});

test("the programme page with seats, rules and earlier versions", async ({ page }, info) => {
  await seedMeritSeats(COLLEGE);
  await seedMeritSeats({
    rules: [
      { programme: PHYSICS, rules: { weights: { class_12: 100 }, tie_breaks: ["older"], conversions: [] }, saved_by_name: "Asha Admin" },
      { programme: PHYSICS, rules: { weights: { class_12: 40, entrance: 60 }, entrance_out_of: 800, tie_breaks: ["class_12", "older"], conversions: [{ from: "st", to: "sc" }, { from: "women", to: "same" }] }, saved_by_name: "Meera Merit" },
    ],
  });
  await signInAndEnrol(page, "director@college.test");
  await page.goto(programmePage(PHYSICS));
  await expect(page.getByText("ST seats go to SC; seats for women go to the ordinary seats of the same category.", { exact: false }).first()).toBeVisible();
  await page.getByText("Earlier versions").click();
  await expect(page.getByText("Merit score out of 100: Class 12 marks 100.")).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "programme-director");
  await page.goto(programmePage(PHYSICS));
  await page.getByText("Change the rules").click();
  await expect(pick(page, "from_1")).toHaveValue("st");
  await expectFits(page);
  // Not lookWhenShooting: it loads the page again, which closes the form.
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await shot(page, info, `programme-change-rules-${scheme}-en`);
  }
  await page.goto(`${programmePage(PHYSICS)}?lang=hi`);
  await page.getByText("नियम बदलें").click();
  await expectFits(page);
  await shot(page, info, "programme-change-rules-dark-hi");
  await page.emulateMedia({ colorScheme: "light" });
  await shot(page, info, "programme-change-rules-light-hi");
});

// The administrator's phone bar has no room for the Seat Matrix, so Staff home leads there; the director's bar holds it.
test("Staff home leads to the Seat Matrix where the phone bar has no room for it", async ({ page }) => {
  await signInAndEnrol(page);
  await page.goto("/staff");
  await expect(page.getByRole("main").getByRole("link", { name: "Seat Matrix" })).toBeVisible();
  await page.context().clearCookies();
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff");
  await expect(page.getByRole("main").getByRole("link", { name: "Seat Matrix" })).toHaveCount(0);
});
