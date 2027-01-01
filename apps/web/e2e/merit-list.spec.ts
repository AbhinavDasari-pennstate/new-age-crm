import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { APP, TOTP_CODE } from "./support/env";
import { expectAccessible, resetBackend, signInAndEnrol, signInAsStaff } from "./support/helpers";
import { expectFits, lookWhenShooting } from "./support/look";
import { LISTS, meritStateNow, NEW_RULES, PHYSICS, SCORE_FILE, seedMeritSeats, signInMerit } from "./support/merit";

test.beforeEach(resetBackend);

const HOME = "/staff/merit";
const LIST = `${HOME}/${PHYSICS}`;
const SCORES = `${HOME}/scores`;
const DIRECTOR = "00000000-0000-4000-8000-0000000000a9";
const OFFICER = "00000000-0000-4000-8000-0000000000ab";
const draftBy = (by: string, by_name: string) => seedMeritSeats({ drafts: [{ programme: PHYSICS, by, by_name }] });
const entrance = Object.fromEntries(SCORE_FILE.split("\n").slice(1).map((l) => l.split(",")));
/** The same people with their scores already in, for the states that come after an import. */
const SCORED = { ...LISTS, applicants: LISTS.applicants!.map((a) => (entrance[a.number] ? { ...a, entrance: entrance[a.number] } : a)) };
const person = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });

async function bringIn(page: Page, checksum: string) {
  await page.getByLabel("BSc Physics").check();
  await page.getByLabel("What the scores are").fill("CUET UG 2027");
  await page.getByLabel("The file (CSV)").setInputFiles({ name: "scores.csv", mimeType: "text/csv", buffer: Buffer.from(SCORE_FILE) });
  await page.getByLabel("SHA-256 checksum of the file").fill(checksum);
  await page.getByRole("button", { name: "Bring in the scores" }).click();
}
const sumOf = (text: string) => createHash("sha256").update(text).digest("hex");

test("scores come in, a draft is made, the director publishes it and the Seat Matrix shows what is left", async ({ page }, info) => {
  await seedMeritSeats(LISTS);
  await signInMerit(page);
  await expect(page.getByText("No list yet", { exact: true })).toBeVisible();
  await expect(page.getByText("6 seats, 9 ready, 3 with documents still being checked")).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "merit-home-officer");

  await page.getByRole("link", { name: "Entrance scores" }).click();
  await expect(page.getByText("No scores have been brought in for this intake.")).toBeVisible();
  await lookWhenShooting(page, info, "scores-form");

  // A checksum of another file: nothing is read, and the choices that are not typed words are still there.
  await bringIn(page, sumOf("another file"));
  await expect(page.getByText("This file is not the one the checksum was made from. Nothing was read.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("BSc Physics")).toBeChecked();
  await expect(page.getByLabel("What the scores are")).toHaveValue("");
  await expect(page.getByLabel("SHA-256 checksum of the file")).toHaveValue(sumOf("another file"));
  await expectAccessible(page);
  await lookWhenShooting(page, info, "scores-wrong-checksum");

  await bringIn(page, sumOf(SCORE_FILE));
  await expect(page.getByText("8 of 10 rows matched and were stored.")).toBeVisible();
  await expect(page.getByText("Not stored: 2 rows. Row 1 is the headings.")).toBeVisible();
  await expect(page.getByText("No applicant has this number: row 10.")).toBeVisible();
  await expect(page.getByText("No score, or not a number: row 11.")).toBeVisible();
  await expect(page.getByText(`Checksum starts ${sumOf(SCORE_FILE).slice(0, 12)}`)).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "scores-imported");

  await page.getByRole("link", { name: "All merit lists" }).click();
  await page.getByRole("link", { name: "BSc Physics" }).click();
  await expect(page.getByText("No list yet.")).toBeVisible();
  await expect(page.getByText("9 ready to be ranked, 3 with documents still being checked.")).toBeVisible();
  await lookWhenShooting(page, info, "list-none");
  await page.getByRole("button", { name: "Make the draft list" }).click();
  await expect(page.getByText("The draft list is made.")).toBeVisible();
  await expect(page.getByText("The director publishes it.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Publish" })).toHaveCount(0);

  await page.context().clearCookies();
  await signInAndEnrol(page, "director@college.test");
  // The count is in the menu on a wide screen and on Staff home on a phone.
  await page.goto("/staff");
  await expect(page.getByRole("link", { name: "Merit Lists, 1 waiting" }).first()).toBeVisible();
  await lookWhenShooting(page, info, "staff-home-director");
  await page.goto(HOME);
  await expect(page.getByText("Draft of 8, not published yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "Entrance scores" })).toHaveCount(0);
  await lookWhenShooting(page, info, "merit-home-director");
  await page.getByRole("link", { name: "BSc Physics" }).click();

  // What stands beside each person.
  await expect(person(page, "Aarav Menon")).toContainText("General rank 1, General seat");
  await expect(person(page, "Aarav Menon")).toContainText("Class 12: 94.40, entrance: 712");
  await expect(person(page, "Lakshmi Venkataraghavan")).toContainText("General seat for women");
  await expect(person(page, "Farah Ali")).toContainText(/Same score as rank \d\. Date of birth decided the order\./);
  await expect(person(page, "Kavita Bairwa")).toContainText("SC rank 1, SC seat");
  await expect(person(page, "Devansh Patel")).toContainText("Says OBC-NCL, certificate not verified, so counted as General");
  await expect(person(page, "Sana Qureshi")).toContainText("Not ranked: no entrance score");
  await expect(page.getByText("ST seat, moved under the rules because nobody of ST was waiting")).toBeVisible();
  // The margin holds two decimals at the normal size, inside its column; the full figure stands with the marks.
  await expect(page.getByText(/^Score 72\.03425925, Class 12: /)).toBeVisible();
  const long = page.getByText("72.03", { exact: true });
  expect(await long.evaluate((el) => el.getBoundingClientRect().left >= 0 && el.scrollWidth <= el.parentElement!.clientWidth)).toBe(true);
  await expect(page.getByText("Merit score out of 100: Class 12 marks 40, entrance score 60 (out of 800).", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Make the draft list" })).toHaveCount(0);
  await expectAccessible(page);
  await expectFits(page);
  await lookWhenShooting(page, info, "list-draft-director");

  await page.getByRole("link", { name: /^Waiting,/ }).click();
  await expect(person(page, "Aarav Menon")).toHaveCount(0);
  await page.getByRole("link", { name: /^Not ranked,/ }).click();
  await expect(person(page, "Sana Qureshi")).toBeVisible();

  await page.getByRole("link", { name: "Publish" }).click();
  await expect(page.getByText("It cannot be taken back.")).toBeVisible();
  await expect(page.getByText("Applicants are not told by this.")).toBeVisible();
  await expect(page.getByText("Not on it because their documents are still being checked: 3.")).toBeVisible();
  await expect(page.getByText("People ranked on it: 8. Seats it promises: 6.")).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "publish-confirm");
  await page.getByRole("button", { name: "Publish the list" }).click();
  await expect(page.getByText("The list is published.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Publish" })).toHaveCount(0);
  await lookWhenShooting(page, info, "list-published");

  await page.goto(HOME);
  await expect(page.getByText("Published, 6 seats promised, 2 waiting")).toBeVisible();
  await page.goto("/staff/seat-matrix");
  await expect(page.getByRole("row").filter({ hasText: "BSc Physics" })).toContainText("6 left");
  await expect(page.getByText("Publishing a merit list does not by itself take a seat.")).toBeVisible();
});

test("the one who made the draft is told why there is no Publish, also if the press arrives anyway", async ({ page, baseURL }, info) => {
  await seedMeritSeats(SCORED);
  await draftBy(DIRECTOR, "Divya Director");
  await signInAndEnrol(page, "director@college.test");
  await page.goto(LIST);
  const words = "You made this draft, so another director has to publish it.";
  await expect(page.getByText(words)).toBeVisible();
  await expect(page.getByRole("link", { name: "Publish" })).toHaveCount(0);
  await expectAccessible(page);
  await lookWhenShooting(page, info, "own_draft");
  await page.goto(`${LIST}?confirm=1`);
  await expect(page.getByRole("button", { name: "Publish the list" })).toHaveCount(0);

  const { lists } = await meritStateNow();
  const res = await page.request.post(`${LIST}/action`, {
    headers: { origin: baseURL ?? APP },
    multipart: { intent: "publish", intake: "44444444-4444-4444-8444-000000000001", quota: "general", run: lists[0]!.run_id },
    maxRedirects: 0,
  });
  await page.goto(res.headers().location!);
  await expect(page.getByRole("status").filter({ hasText: words })).toHaveCount(1);
  expect((await meritStateNow()).lists[0]!.published_at).toBeNull();
  await page.goto(`${LIST}?lang=hi`);
  await expect(page.getByText("यह मसौदा आपने बनाया है, इसलिए इसे किसी दूसरे निदेशक को जारी करना होगा।")).toBeVisible();
});

test("a draft made before the rules changed cannot be published", async ({ page }, info) => {
  await seedMeritSeats(SCORED);
  await draftBy(OFFICER, "Meera Merit");
  await seedMeritSeats(NEW_RULES);
  await signInAndEnrol(page, "director@college.test");
  await page.goto(LIST);
  await expect(page.getByText("The rules were changed after this draft was made. It must be made again.")).toBeVisible();
  await expect(page.getByText("The merit officer has to make it again.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Publish" })).toHaveCount(0);
  await expectAccessible(page);
  await lookWhenShooting(page, info, "list-stale");
});

test("a draft with nobody ranked says so, has no Publish and does not wait for the director", async ({ page }, info) => {
  // The rules need an entrance score and none is in yet, so everybody on the draft is left out.
  await seedMeritSeats(LISTS);
  await draftBy(OFFICER, "Meera Merit");
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff");
  await expect(page.getByRole("link", { name: /Merit Lists, \d+ waiting/ })).toHaveCount(0);
  await page.goto(LIST);
  await expect(page.getByText("Nobody on this draft could be ranked. The list says why for each person. Put that right, then make it again.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Publish" })).toHaveCount(0);
  await expect(person(page, "Aarav Menon")).toContainText("General category");
  await expect(person(page, "Aarav Menon")).toContainText("Not ranked: no entrance score");
  await expect(page.getByText("The merit officer has to make it again.")).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "list-unranked");

  await page.context().clearCookies();
  await signInMerit(page);
  await page.goto(LIST);
  await expect(page.getByRole("button", { name: "Make it again" })).toBeVisible();
  await expect(page.getByText("The merit officer has to make it again.")).toHaveCount(0);
});

test("the director publishes with JavaScript off", async ({ page, browser, baseURL }) => {
  await seedMeritSeats(SCORED);
  await draftBy(OFFICER, "Meera Merit");
  await signInAndEnrol(page, "director@college.test");
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL, storageState: await page.context().storageState() });
  const plain = await context.newPage();
  await plain.goto(LIST);
  await plain.getByRole("link", { name: "Publish" }).click();
  await plain.getByRole("button", { name: "Publish the list" }).click();
  await expect(plain.getByText("The list is published.")).toBeVisible();
  await context.close();
});

// No name, category or count of the list may reach anybody but the merit officer of the programme and the director.
for (const email of ["ravi@college.test", "tl@college.test", "scrutiny@college.test", "admin@college.test", "viewer@college.test"]) {
  test(`${email} reads nothing of a merit list`, async ({ page }, info) => {
    await seedMeritSeats(SCORED);
    await draftBy(OFFICER, "Meera Merit");
    // The scrutiny officer's home is their queue, so the second step is passed by hand.
    if (email.startsWith("scrutiny")) {
      await signInAsStaff(page, email);
      await page.getByLabel("6 digit code").fill(TOTP_CODE);
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page).toHaveURL(/\/staff\/scrutiny$/);
    } else await signInAndEnrol(page, email);
    for (const path of [HOME, LIST, `${LIST}?confirm=1`, SCORES]) {
      await page.goto(path);
      await expect(page.getByRole("status")).toContainText(/You cannot open|Only the merit officer/);
      expect(await page.content()).not.toMatch(/Aarav|Devansh|NA-27-0001|OBC|SC (rank|seat)|General rank|Draft of|seats promised/);
    }
    await expect(page.getByRole("link", { name: /^Merit/ })).toHaveCount(0);
    if (email.startsWith("ravi")) {
      await page.goto(LIST);
      await lookWhenShooting(page, info, "list-refused");
    }
  });
}
