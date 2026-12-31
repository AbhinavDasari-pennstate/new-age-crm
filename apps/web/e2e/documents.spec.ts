// The Documents page as an applicant and a parent see it, against the fake backend and the real routes, folder store and
// scan pass. The fake proves nothing about the database's rules; the SQL tests do.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { applicant, choose, documentsState, row, scan, seed, status, store } from "./support/documents";
import { APP, appEnv } from "./support/env";
import { backendState, expectAccessible, openParentPath, resetBackend } from "./support/helpers";
import { expectFits, lookWhenShooting, shot } from "./support/look";
import { childDetails, consent, readyParent } from "./support/parent";

test.beforeEach(resetBackend);

const fixture = (name: string) => readFileSync(path.join(__dirname, "../../../packages/core/src/documents/fixtures", name));
const AGO = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** A JPEG as a phone camera writes it: stored sideways with a note to turn it, and notes about where it was taken. */
async function cameraPhoto(page: Page): Promise<Buffer> {
  const jpeg = Buffer.from(
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 3000;
      canvas.height = 2200;
      const g = canvas.getContext("2d")!;
      // Noise, so the picture does not shrink to nothing however it is saved.
      for (let y = 0; y < canvas.height; y += 4) {
        for (let x = 0; x < canvas.width; x += 4) {
          g.fillStyle = `rgb(${Math.random() * 255},${Math.random() * 255},${Math.random() * 255})`;
          g.fillRect(x, y, 4, 4);
        }
      }
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.95));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    }),
  );
  // EXIF: orientation 6 (turn a quarter right), then a place and a device.
  const tiff = Buffer.concat([Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]), Buffer.from("GPS 17.3850N 78.4867E Phone-Model-X")]);
  const exif = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  const head = Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255]);
  return Buffer.concat([jpeg.subarray(0, 2), head, exif, jpeg.subarray(2)]);
}

/** Width and height from a JPEG's frame header. */
function dimensions(jpeg: Uint8Array): { width: number; height: number } {
  const b = Buffer.from(jpeg);
  for (let at = 2; at < b.length; at += 2 + b.readUInt16BE(at + 2)) {
    const marker = b[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc3) return { height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7) };
  }
  throw new Error("no frame header");
}

test("a photo is drawn again: smaller, the right way up, as JPEG, without the camera's notes, and its name stays here", async ({ page }) => {
  await applicant(page);
  await seed({ applications: [{}] });
  await page.goto("/account/documents");
  const sent: string[] = [];
  page.on("request", (r) => sent.push(`${r.url()} ${r.resourceType() === "fetch" ? (r.postData() ?? "") : ""} ${JSON.stringify(r.headers())}`));
  const photo = await cameraPhoto(page);
  expect(photo.includes("Phone-Model-X")).toBe(true);
  await choose(page, "class_10", { name: "my-secret-file-name.jpg", mimeType: "image/jpeg", buffer: photo });
  await expect(status(page, "class_10")).toHaveText("Checking the file. This usually takes a minute.", { timeout: 20_000 });

  const [doc] = (await documentsState()).documents;
  expect(doc!.contentType).toBe("image/jpeg");
  const stored = Buffer.from((await store().store.get(doc!.key))!);
  expect([...stored.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  // Turned upright (the sideways 3000 by 2200 is 2200 by 3000) and then at most 2000 on the long side.
  expect(dimensions(stored)).toEqual({ width: 1467, height: 2000 });
  expect(stored.includes("Exif")).toBe(false);
  expect(stored.includes("Phone-Model-X")).toBe(false);
  expect(stored.length).toBeLessThanOrEqual(1_000_000);
  expect(sent.join("\n")).not.toContain("my-secret-file-name");
  await expectAccessible(page);
});

test("a PDF with an Aadhaar number is turned away, with what to do next", async ({ page }, info) => {
  await applicant(page);
  await seed({ applications: [{}] });
  await page.goto("/account/documents");
  // Chosen the way a person on a phone does it: a tap on the button, then the file.
  const picker = page.waitForEvent("filechooser");
  await row(page, "class_10").getByText("Choose a file").click();
  await (await picker).setFiles({ name: "marks.pdf", mimeType: "application/pdf", buffer: fixture("chromium-aadhaar.pdf") });
  await expect(status(page, "class_10")).toHaveText("Checking the file. This usually takes a minute.", { timeout: 20_000 });
  expect((await scan()).refused).toBe(1);
  await expect(status(page, "class_10")).toHaveText(
    "We found a number that looks like an Aadhaar number, so we did not keep the file. Cover or remove the number and send it again. If there is no Aadhaar number in it, send a photo of the page instead.",
    { timeout: 15_000 },
  );
  await expect(row(page, "class_10").getByLabel("Send a new file: Class 10 marksheet")).toBeAttached();
  // The words hold the keyboard's place; after a tap they must not be boxed as if someone had tabbed there.
  expect(await status(page, "class_10").evaluate((el) => [el === document.activeElement, el.matches(":focus-visible")])).toEqual([true, false]);
  await expect(row(page, "class_10").getByRole("button", { name: /^Open/ })).toHaveCount(0);
  await expectAccessible(page);
  await shot(page, info, "refused-aadhaar");
});

test("too large, or not a PDF or a photo this browser can read: said before anything is sent", async ({ page }) => {
  await applicant(page);
  await seed({ applications: [{}] });
  await page.goto("/account/documents");
  const calls: string[] = [];
  page.on("request", (r) => (r.url().includes("/api/v1/") ? calls.push(r.url()) : undefined));
  await choose(page, "class_10", { name: "big.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(10_485_760)]) });
  await expect(status(page, "class_10")).toHaveText("This file is larger than 10 MB. Choose a smaller PDF, or send a photo.");
  await choose(page, "class_12", { name: "photo.heic", mimeType: "image/heic", buffer: Buffer.from("\0\0\0\x18ftypheic-not-a-picture-this-browser-knows") });
  await expect(status(page, "class_12")).toHaveText("This file cannot be sent. Take the photo again as a JPEG, or send a PDF.");
  expect(calls).toEqual([]);
  await expectAccessible(page);
});

test("signed out in the middle: the page says to sign in again and choose the same file", async ({ page, context }) => {
  await applicant(page);
  await seed({ applications: [{}] });
  await page.goto("/account/documents");
  await context.clearCookies();
  await choose(page, "class_10", { name: "marks.pdf", mimeType: "application/pdf", buffer: fixture("chromium-marksheet.pdf") });
  await expect(status(page, "class_10")).toHaveText("You have been signed out. Sign in again and choose the same file.");
  await expect(row(page, "class_10").getByRole("link", { name: "Sign in" })).toBeVisible();
  // Two short words: in a narrower font than this machine's the link must still be wide enough to tap.
  await page.addStyleTag({ content: "main a { letter-spacing: -1px; }" });
  await expectAccessible(page);
});

/** One document of every status in one open application, and a closed application beside it. */
async function everyStatus(): Promise<void> {
  await seed({
    applications: [
      {
        id: "00000000-0000-4000-8000-0000000000e1", number: "NA-APP-2027-014",
        required: [
          ...["class_10", "class_12", "cuet_scorecard", "category_certificate", "transfer_certificate", "migration", "photo", "signature"].map((type) => ({ type, for: "all" })),
          ...["income_certificate", "pwd_certificate"].map((type) => ({ type, for: "if_applies" })),
          ...["passport", "oci_card"].map((type) => ({ type, for: "nri_foreign" })),
        ],
      },
      { id: "00000000-0000-4000-8000-0000000000e2", number: "NA-APP-2026-007", open: false, required: [{ type: "class_10", for: "all" }, { type: "class_12", for: "all" }] },
      { id: "00000000-0000-4000-8000-0000000000e3", number: null, required: [], programmes: [{ en: "MA English", hi: "एमए अंग्रेज़ी" }] },
    ],
    documents: [
      { type: "class_10" },
      { type: "class_12", verification: "verified" },
      { type: "cuet_scorecard", verification: "rejected", rejectionReason: "The <roll number> is cut off" },
      { type: "category_certificate", source: "digilocker", issuer: "Revenue Department" },
      { type: "transfer_certificate", scanStatus: "refused", scanNote: "wrong_type" },
      { type: "migration", scanStatus: "infected" },
      { type: "photo", scanStatus: "error", scanNote: "unscannable" },
      { type: "income_certificate", scanStatus: "pending", uploadedAt: null },
      { type: "pwd_certificate", scanStatus: "refused", scanNote: "locked" },
      { type: "passport", scanStatus: "pending" },
      { type: "oci_card", uploadedAt: "2026-11-02T08:00:00Z" },
      { type: "oci_card", scanStatus: "refused", scanNote: "missing" },
      { type: "class_10", applicationId: "00000000-0000-4000-8000-0000000000e2", scanStatus: "pending", uploadedAt: AGO(12) },
      { type: "class_12", applicationId: "00000000-0000-4000-8000-0000000000e2", verification: "rejected", rejectionReason: "Page 2 is missing" },
    ],
  });
}

const EVERY: [string, string][] = [
  ["class_10", "Received. The college will look at it."],
  ["class_12", "Checked by the college."],
  ["cuet_scorecard", "Please send this again: The <roll number> is cut off"],
  ["category_certificate", "Issuer verified: Revenue Department (from DigiLocker)."],
  ["transfer_certificate", "This file could not be read as a PDF or a photo. Send a different PDF, or a clear photo."],
  ["migration", "We found a virus in this file, so we did not keep it. Send a clean copy, from another device if you can."],
  ["photo", "We could not check this file. Send it again, or send a photo of it."],
  ["signature", "Not sent yet."],
  ["income_certificate", "Not finished. Choose the same file again and we carry on where it stopped."],
  ["pwd_certificate", "This PDF has a password, so we did not keep it. Save it without a password and send it again, or send a photo."],
  ["passport", "Checking the file. This usually takes a minute."],
  ["oci_card", "The file did not arrive whole. Send it again."],
];

test("every status says what happened in its own words, with the actions that fit", async ({ page }, info) => {
  await applicant(page);
  // The account page offers Documents only once there is an application.
  await page.goto("/account");
  await expect(page.getByRole("link", { name: "Documents" })).toHaveCount(0);
  await everyStatus();
  await page.goto("/account");
  await page.getByRole("link", { name: "Documents" }).click();
  await expect(page).toHaveURL(/\/account\/documents$/);

  const open = page.getByRole("region", { name: "Application NA-APP-2027-014" });
  for (const [type, text] of EVERY) await expect(open.getByTestId(`document-${type}`).getByTestId("status")).toHaveText(text);
  await expect(open.getByTestId("document-oci_card")).toContainText("The college has the earlier file.");
  await expect(open.getByTestId("document-income_certificate")).toContainText("Only if it applies to you");
  await expect(open.getByTestId("document-passport")).toContainText("Only for NRI and foreign applicants");
  // Verified takes no new file; a clean file can be opened.
  await expect(open.getByTestId("document-class_12").locator('input[type="file"]')).toHaveCount(0);
  for (const type of ["class_10", "class_12", "cuet_scorecard", "category_certificate", "oci_card"]) await expect(open.getByTestId(`document-${type}`).getByRole("button", { name: /^Open: / })).toBeVisible();
  await expect(open.getByRole("button", { name: /^Open: / })).toHaveCount(5);
  await expect(open.locator('input[type="file"]')).toHaveCount(11);
  await expect(open.getByTestId("document-signature").getByLabel("Choose a file: Signature")).toBeAttached();
  // The mulberry button marks what the person still has to do: a required file not sent, or one to send again.
  const primary = (type: string) => open.getByTestId(`document-${type}`).locator("label").evaluate((el) => el.className.includes("bg-pri"));
  for (const type of ["signature", "cuet_scorecard", "income_certificate", "migration"]) expect(await primary(type), type).toBe(true);
  for (const type of ["class_10", "category_certificate", "passport"]) expect(await primary(type), type).toBe(false);

  const closed = page.getByRole("region", { name: "Application NA-APP-2026-007" });
  await expect(closed).toContainText("Documents can no longer be changed for this application. Ask the admissions office.");
  await expect(closed.locator('input[type="file"]')).toHaveCount(0);
  await expect(closed.getByTestId("document-class_10").getByTestId("status")).toHaveText("Checking the file is taking longer than usual. You can close this page and come back.");
  // Nothing can be sent there, so it does not ask for anything.
  await expect(closed.getByTestId("document-class_12").getByTestId("status")).toHaveText("The college sent this back: Page 2 is missing");
  await expect(page.getByText("Send a PDF or a clear photo of each document, up to 10 MB.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Your application" })).toContainText("The college has not listed the documents it needs yet.");

  // The file control is reached and worked from the keyboard, with a ring that shows where it is.
  const input = open.getByTestId("document-signature").locator('input[type="file"]');
  await input.focus();
  await expect(input).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(await open.getByTestId("document-signature").locator("label").evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  await input.blur();
  await expectAccessible(page);
  await shot(page, info, "mix-of-states");

  await page.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(page);
  await shot(page, info, "mix-of-states-dark");
});

test("Hindi: the whole page and its statuses", async ({ page }, info) => {
  await applicant(page);
  await everyStatus();
  await page.goto("/account/documents?lang=hi");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("आपके दस्तावेज़");
  await expect(status(page, "class_12").first()).toHaveText("कॉलेज ने जाँच लिया है।");
  await expect(page.getByText("अपना आधार न भेजें।")).toBeVisible();
  await expect(row(page, "signature").getByText("फ़ाइल चुनें")).toBeVisible();
  await expectAccessible(page);
  await shot(page, info, "hindi");
});

test("Open sends the person to the file; another person's document is refused", async ({ page, context }) => {
  await applicant(page);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const key = "documents/00000000-0000-4000-8000-00000000f001";
  await store().store.put(key, jpeg, "image/jpeg");
  const theirs = "00000000-0000-4000-8000-00000000d002";
  await seed({
    applications: [{ id: "00000000-0000-4000-8000-0000000000e1" }, { id: "00000000-0000-4000-8000-0000000000e9", owner: "00000000-0000-4000-8000-0000000000ff" }],
    documents: [
      { type: "class_10", key, contentType: "image/jpeg" },
      { id: theirs, type: "class_12", applicationId: "00000000-0000-4000-8000-0000000000e9", key, contentType: "image/jpeg" },
    ],
  });
  await page.goto("/account/documents");
  await expect(page.getByTestId("status").filter({ hasText: "Received" })).toHaveCount(1);
  const opened = context.waitForEvent("response", (r) => r.url().includes("/api/v1/files?"));
  await page.getByRole("button", { name: "Open: Class 10 marksheet" }).click();
  const file = await opened;
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toBe("image/jpeg");
  expect(file.headers()["cache-control"]).toContain("no-store");

  const refused = await page.request.post("/api/v1/documents/open", { form: { document_id: theirs, lang: "en" }, headers: { origin: APP }, maxRedirects: 0 });
  expect(refused.status()).toBe(303);
  expect(refused.headers().location).toBe(`${APP}/account/documents?error=open`);
  await page.goto("/account/documents?error=open");
  await expect(page.getByRole("alert").filter({ hasText: "could not be opened" })).toBeVisible();
  await expectAccessible(page);
});

test("where the agreement is missing the page asks for it, leads to it, and takes nothing until then", async ({ page }, info) => {
  await applicant(page);
  const id = "00000000-0000-4000-8000-0000000000e4";
  await seed({ applications: [{ id, number: "NA-APP-2027-031", consentNeeded: true }], documents: [{ type: "class_10", applicationId: id }], digilocker: true });
  await page.goto("/account/documents");
  const section = page.getByRole("region", { name: "Application NA-APP-2027-031" });
  await expect(section).toContainText("We need your agreement before you can send documents for this application.");
  await expect(section).not.toContainText("can no longer be changed");
  await expect(section.getByRole("link", { name: "Read and agree" })).toHaveAttribute("href", `/account/application/${id}`);
  await expect(section.locator('input[type="file"]')).toHaveCount(0);
  await expect(section.getByRole("button", { name: /Fetch from DigiLocker/ })).toHaveCount(0);
  await expect(status(page, "class_10")).toHaveText("Received. The college will look at it.");
  await expectAccessible(page);
  await shot(page, info, "agreement-needed");
  await page.goto("/account/documents?lang=hi");
  await expect(page.getByRole("link", { name: "पढ़ें और सहमति दें" })).toHaveAttribute("href", `/account/application/${id}?lang=hi`);
  await expectAccessible(page);
});

test("a parent sees a section for each child, by first name", async ({ page }, info) => {
  await openParentPath();
  await readyParent(page);
  await consent(page);
  await childDetails(page, "Maya");
  await expect(page).toHaveURL(/\/account\?added=/);
  await page.getByRole("link", { name: "Add another child" }).click();
  await consent(page);
  await childDetails(page, "Arjun");
  await expect(page).toHaveURL(/\/account\?added=/);
  const children = (await backendState()).parent.children;
  await seed({
    applications: children.map((c, i) => ({ owner: c.ownerId, child: c.firstName, number: `NA-APP-2027-0${20 + i}`, required: [{ type: "class_10", for: "all" }, { type: "photo", for: "all" }] })),
  });
  await page.goto("/account");
  await page.getByRole("link", { name: "Documents" }).click();
  for (const [i, name] of ["Maya", "Arjun"].entries()) {
    const section = page.getByRole("region", { name: `${name}: application NA-APP-2027-0${20 + i}` });
    await expect(section.getByLabel(`Choose a file: Class 10 marksheet (${name})`)).toBeAttached();
    // The number is read out over the phone, so it is never broken over two lines.
    const lines = await section.getByRole("heading", { level: 2 }).evaluate((heading, number) => {
      const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent!.indexOf(number);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + number.length);
        return range.getClientRects().length;
      }
      return 0;
    }, `NA-APP-2027-0${20 + i}`);
    expect(lines).toBe(1);
  }
  await expectAccessible(page);
  await shot(page, info, "parent-two-children");
});

test("without JavaScript the page says documents cannot be sent, and offers no control", async ({ page, browser }) => {
  await applicant(page);
  await everyStatus();
  const plain = await browser.newContext({ javaScriptEnabled: false, baseURL: APP, viewport: page.viewportSize(), storageState: await page.context().storageState() });
  const still = await plain.newPage();
  await still.goto("/account/documents");
  // Switching scripts off this way leaves the browser reading <noscript> as plain text, so the served page is read for it.
  const html = await (await plain.request.get("/account/documents")).text();
  expect(html).toMatch(/<noscript>(?:(?!<\/noscript>).)*Documents cannot be sent here yet\. Ask the admissions office\.(?:(?!<\/noscript>).)*tel:\+919876511111/s);
  await expect(still.locator('input[type="file"]')).toHaveCount(0);
  await expect(status(still, "class_12").first()).toHaveText("Checked by the college.");
  await plain.close();
});

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

test("where there is no file store yet, the list still shows and nothing can be sent", async ({ page }, info) => {
  await applicant(page);
  await everyStatus();
  // A second copy of the built app that says it is staging: the same session cookie, no file store.
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const app = spawn(process.execPath, ["scripts/start-standalone.mjs"], { cwd: path.join(__dirname, ".."), env: { ...process.env, ...appEnv, PORT: String(port), APP_URL: url, APP_ENV: "staging" }, stdio: "ignore" });
  try {
    await expect.poll(() => fetch(url).then((r) => r.status, () => 0), { timeout: 20_000 }).toBe(200);
    await page.goto(`${url}/account/documents`);
    await expect(page.getByText("Documents cannot be sent here yet. Ask the admissions office.")).toBeVisible();
    await expect(page.getByRole("link", { name: "admissions@newage.test" }).first()).toBeVisible();
    await expect(status(page, "class_12").first()).toHaveText("Checked by the college.");
    // It never asks for what it cannot take.
    await expect(status(page, "migration")).toHaveText("We found a virus in this file, so we did not keep it.");
    await expect(page.getByText(/Send a PDF|Do not send your Aadhaar|send (it|this) again/i)).toHaveCount(0);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Open: / })).toHaveCount(0);
    expect((await page.request.get(`${url}/api/v1/files?op=get`)).status()).toBe(404);
    await expectAccessible(page);
    await shot(page, info, "sending-off");
  } finally {
    app.kill();
  }
});

// R2-M5: what the college asked for, and taking a file back.
const ASKED = [
  { type: "class_10", reason_code: "cut_off", note: "<b>The bottom</b> is missing." },
  { type: "transfer_certificate", reason_code: "missing", note: null },
];

test("what the college asks for stands first, each row says why, and the account page says how many", async ({ page }, info) => {
  await applicant(page);
  await seed({ applications: [{ asked: ASKED }], documents: [{ type: "class_10", verification: "rejected", rejectionCode: "cut_off", rejectionReason: "<b>The bottom</b> is missing." }] });
  await page.goto("/account");
  await expect(page.getByRole("link", { name: "Documents: the college asks you for 2" })).toBeVisible();
  await expectFits(page);
  await lookWhenShooting(page, info, "account-documents-asked");
  await page.goto("/account/documents");
  await expect(page.getByText("The college asks you for 2 documents.")).toBeVisible();
  // The officer's words are text, not markup, and no message is spoken of.
  await expect(status(page, "class_10")).toHaveText("Please send this again: Part of it is cut off. The college wrote: <b>The bottom</b> is missing.");
  await expect(row(page, "class_10").locator("b")).toHaveCount(0);
  await expect(row(page, "transfer_certificate")).toContainText("The college asks for this. It does not have it yet.");
  await expect(row(page, "transfer_certificate")).not.toContainText("Not sent yet.");
  // What the college asked for is at the top of the application.
  expect((await page.locator('[data-testid^="document-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")))).slice(0, 2)).toEqual(["document-class_10", "document-transfer_certificate"]);
  await expect(page.getByRole("main")).not.toContainText("message");
  // Its file was decided, so nothing of this application can be taken back.
  await expect(page.getByText("Remove", { exact: true })).toHaveCount(0);
  await expectFits(page);
  await lookWhenShooting(page, info, "documents-asked");
  await page.goto("/account/documents?lang=hi");
  await expect(page.getByText("कॉलेज आपसे 2 दस्तावेज़ माँगता है।")).toBeVisible();
  await expect(status(page, "class_10")).toContainText("इसका कुछ हिस्सा कटा हुआ है।");
});

/** The open question in all four looks: a reload closes it, so lookWhenShooting cannot take it. */
async function removeQuestion(page: Page, info: TestInfo): Promise<void> {
  test.slow();
  for (const scheme of ["light", "dark"] as const) {
    for (const lang of ["hi", "en"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`/account/documents?lang=${lang}`, { waitUntil: "networkidle" });
      await row(page, "class_10").locator("summary").click();
      await expect(row(page, "class_10").locator("details button")).toBeVisible();
      await expectFits(page);
      await shot(page, info, `documents-remove-question-${scheme}-${lang}`);
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("a file is taken back after a question, and a refusal that came too late says so", async ({ page }, info) => {
  await applicant(page);
  await seed({ applications: [{}], documents: [{ type: "class_10" }, { type: "class_12" }] });
  await page.goto("/account/documents");
  await page.getByText("Remove", { exact: true }).first().click();
  await expect(row(page, "class_10")).toContainText("Remove this file?");
  await expectFits(page);
  if (process.env.E2E_SHOTS_DIR) await removeQuestion(page, info);
  await page.goto("/account/documents");
  await row(page, "class_10").locator("summary").click();
  await page.getByRole("button", { name: "Yes, remove it: Class 10 marksheet" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The file was removed." })).toBeVisible();
  await expect(status(page, "class_10")).toHaveText("Not sent yet.");
  expect((await documentsState()).documents.filter((d) => !d.deleted)).toHaveLength(1);
  await lookWhenShooting(page, info, "documents-removed");

  // The college decides on another file while the page is open.
  await page.goto("/account/documents");
  await seed({ documents: [{ type: "photo", verification: "verified" }] });
  await row(page, "class_12").locator("summary").click();
  await page.getByRole("button", { name: "Yes, remove it: Class 12 marksheet" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The college has started checking your documents, so a file can no longer be removed." })).toBeVisible();
  await expect(page.getByText("Remove", { exact: true })).toHaveCount(0);
  await expectFits(page);
  await lookWhenShooting(page, info, "documents-too-late");
});

test("removing asks first and works without JavaScript", async ({ page, browser, baseURL }, info) => {
  await applicant(page);
  await seed({ applications: [{}], documents: [{ type: "class_10" }] });
  const plain = await browser.newContext({ javaScriptEnabled: false, baseURL, viewport: info.project.use.viewport, storageState: await page.context().storageState() });
  const still = await plain.newPage();
  await still.goto("/account/documents");
  await row(still, "class_10").locator("summary").click();
  await still.getByRole("button", { name: "Yes, remove it: Class 10 marksheet" }).click();
  await expect(still.getByRole("status").filter({ hasText: "The file was removed." })).toBeVisible();
  await plain.close();
});
