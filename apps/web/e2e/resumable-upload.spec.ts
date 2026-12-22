// The quality bar of the upload: the connection drops half way, comes back, and it carries on from the last part that arrived.
import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { applicant, bigPdf, choose, documentsState, row, scan, seed, slowUpload, status, store, watchParts } from "./support/documents";
import { expectAccessible, resetBackend } from "./support/helpers";
import { shot } from "./support/look";

test.beforeEach(resetBackend);

const PDF = { name: "class-10-marksheet.pdf", mimeType: "application/pdf", buffer: bigPdf(9_000_000) };
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

test("a lost connection half way: the page says paused, and it carries on by itself from the part that arrived", async ({ page, context }, info) => {
  await applicant(page);
  await seed({ applications: [{}] });
  await page.goto("/account/documents");
  const sent = watchParts(page);
  await slowUpload(page, 2_500_000);
  const picker = page.waitForEvent("filechooser");
  await row(page, "class_10").getByText("Choose a file").click();
  await (await picker).setFiles(PDF);
  await expect(page.getByTestId("percent")).toHaveText(/^[1-9]\d*% sent$/);
  // The control goes while the file is on its way; the keyboard stays in the row, not back at the top of the page.
  expect(await row(page, "class_10").evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await expect(status(page, "class_10")).toHaveText("Sending. You can keep using this page, but do not close it.");
  await shot(page, info, "sending");

  await expect.poll(() => sent.includes(2), { timeout: 30_000 }).toBe(true);
  await context.setOffline(true);
  await expect(status(page, "class_10")).toHaveText(/^Paused at \d+%\. It carries on by itself when you are back online\.$/);
  const at = Number((await status(page, "class_10").textContent())!.match(/(\d+)%/)![1]);
  expect(at).toBeGreaterThan(20);
  await shot(page, info, "offline-paused");
  await expectAccessible(page);

  await context.setOffline(false);
  await expect(status(page, "class_10")).toHaveText("Checking the file. This usually takes a minute.", { timeout: 30_000 });
  expect(sent.filter((p) => p === 1)).toHaveLength(1);
  expect(sent.filter((p) => p === 2)).toHaveLength(2);

  // The real scan pass, over the same folder: what was stored is what was chosen.
  expect((await scan()).clean).toBe(1);
  const [doc] = (await documentsState()).documents;
  expect(sha((await store().store.get(doc!.key))!)).toBe(sha(PDF.buffer));
  await expect(status(page, "class_10")).toHaveText("Received. The college will look at it.", { timeout: 15_000 });
  await expectAccessible(page);
});

test("a reload half way: choosing the same file again sends only what is missing", async ({ page }) => {
  await applicant(page);
  await seed({ applications: [{}] });
  await page.goto("/account/documents");
  const sent = watchParts(page);
  await slowUpload(page, 2_500_000);
  await choose(page, "class_10", PDF);
  await expect.poll(() => sent.includes(2), { timeout: 30_000 }).toBe(true);

  // Leaving while it sends is warned about.
  const warned: string[] = [];
  page.once("dialog", (d) => {
    warned.push(d.type());
    void d.accept();
  });
  await page.reload();
  expect(warned).toEqual(["beforeunload"]);
  await expect(status(page, "class_10")).toHaveText("Not finished. Choose the same file again and we carry on where it stopped.");
  await expectAccessible(page);

  await choose(page, "class_10", PDF);
  await expect(status(page, "class_10")).toHaveText("Checking the file. This usually takes a minute.", { timeout: 30_000 });
  expect(sent.filter((p) => p === 1)).toHaveLength(1);
  expect((await documentsState()).documents.filter((d) => !d.deleted)).toHaveLength(1);
  expect((await scan()).clean).toBe(1);
  await expect(status(page, "class_10")).toHaveText("Received. The college will look at it.", { timeout: 15_000 });
});
