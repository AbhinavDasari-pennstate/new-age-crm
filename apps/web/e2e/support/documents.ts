// What the two document specs share: an applicant who is signed in, a seeded application, the files they choose, and the
// real scan pass over the folder the app writes to.
import { documentsRuntime, runDocumentScan } from "@newage/core/documents";
import { onePage, show } from "../../../../packages/core/src/documents/fixtures/build";
import { randomBytes } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import { confirmWithCode, passAgeGate, sendDetails } from "./enquiry";
import { DOCUMENT_STORE_DIR, FAKE, SERVICE_KEY } from "./env";
import type { DocumentSeed, FakeApplication, FakeDocument } from "./fake-documents";

export const store = () => documentsRuntime({ APP_ENV: "test", DOCUMENT_STORE_DIR })!;

export async function seed(data: DocumentSeed): Promise<void> {
  await fetch(`${FAKE}/__test/documents-seed`, { method: "POST", body: JSON.stringify(data) });
}
export const documentsState = async (): Promise<{ applications: FakeApplication[]; documents: FakeDocument[]; digilockerRef: string | null }> => (await fetch(`${FAKE}/__test/documents-state`)).json() as never;

/** An adult who has enquired and so is signed in. */
export async function applicant(page: Page): Promise<void> {
  await page.goto("/enquire");
  await passAgeGate(page);
  await sendDetails(page, { contact: "98765 43210", ticks: ["Contact me about my enquiry"] });
  await confirmWithCode(page);
  await expect(page).toHaveURL(/\/account\?done=1$/);
}

/** One pass of the worker, with the real code, over what was uploaded. */
export const scan = () => runDocumentScan({ store: store().store, scanner: store().scanner, baseUrl: FAKE, serviceKey: SERVICE_KEY, log: { error: () => undefined } });

/** A PDF of about `size` bytes: one page of words and a picture of noise. */
export const bigPdf = (size: number): Buffer =>
  onePage({ content: show("Marksheet"), more: [{ dict: "/Type/XObject/Subtype/Image/Width 3000/Height 3000/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/DCTDecode", data: randomBytes(size) }] });

export const row = (page: Page, type: string): Locator => page.getByTestId(`document-${type}`);
export const status = (page: Page, type: string): Locator => row(page, type).getByTestId("status");

/** Chooses a file in a row, as tapping "Choose a file" does. */
export async function choose(page: Page, type: string, file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const input = row(page, type).locator('input[type="file"]');
  await input.setInputFiles(file);
}

/** A slow line, so a part is still on its way when the test cuts it. */
export async function slowUpload(page: Page, bytesPerSecond: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: bytesPerSecond });
}

/** Every part the browser sends, by part number. */
export function watchParts(page: Page): number[] {
  const sent: number[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (r.method() === "PUT" && url.pathname === "/api/v1/files") sent.push(Number(url.searchParams.get("part")));
  });
  return sent;
}
