// What the scrutiny specs share: applications with real files in the store the app reads, what the applicant wrote (sealed as
// the app seals it), and the seed of the fake database.
import { Envelope, LocalKeyProvider } from "@newage/core/crypto";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { store } from "./documents";
import { COLLEGE_SLUG, FAKE, SESSION_SECRET, TOTP_CODE } from "./env";
import { signInAsStaff } from "./helpers";
import type { ScrutinySeed } from "./fake-scrutiny";

const env = new Envelope(new LocalKeyProvider(createHmac("sha256", SESSION_SECRET).update("local-contact-root").digest()), COLLEGE_SLUG);
const seal = async (leadId: string, key: string, text: string): Promise<string> => `\\x${(await env.encrypt(text, { field: `application.${key}`, subjectId: leadId })).toString("hex")}`;

const PDF = readFileSync(path.join(__dirname, "../../../../packages/core/src/documents/fixtures/chromium-marksheet.pdf"));

/** A page of a marksheet, or a face on a plain ground, as a phone would send it. */
export async function picture(page: Page, words: string[], portrait = false): Promise<Buffer> {
  const url = await page.evaluate(
    ([lines, tall]) => {
      const c = document.createElement("canvas");
      c.width = tall ? 600 : 1100;
      c.height = tall ? 750 : 800;
      const g = c.getContext("2d")!;
      g.fillStyle = tall ? "#cfd8e3" : "#fbf8ef";
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = "#222";
      if (tall) {
        g.beginPath();
        g.arc(300, 300, 150, 0, Math.PI * 2);
        g.fill();
        g.fillRect(120, 500, 360, 250);
      }
      g.font = "bold 40px serif";
      (lines as string[]).forEach((line, i) => g.fillText(line, 60, (tall ? 60 : 110) + i * 70));
      return c.toDataURL("image/jpeg", 0.8);
    },
    [words, portrait] as const,
  );
  return Buffer.from(url.split(",")[1]!, "base64");
}

/** Sign in and pass the second step. A scrutiny officer's home is the queue, so it lands there and not on /staff. */
export async function signInOfficer(page: Page): Promise<void> {
  await signInAsStaff(page, "scrutiny@college.test");
  await expect(page).toHaveURL(/\/staff\/mfa$/);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff\/scrutiny$/);
}

export type Doc = { type: string; bytes?: Buffer; pdf?: boolean; verification?: string };

async function file(d: Doc) {
  const key = `documents/${randomUUID()}`;
  const contentType = d.pdf ? "application/pdf" : "image/jpeg";
  const bytes = d.pdf ? PDF : d.bytes!;
  await store().store.put(key, bytes, contentType);
  return { type: d.type, key, contentType, scanStatus: "clean", verification: d.verification ?? "pending", id: randomUUID(), size: bytes.length };
}

export type Case = {
  name: string; number: string; dob?: string; documents: Doc[]; hoursAgo: number; status?: string; mandatory?: string[];
  /** The signed-in applicant's own application; else another person's. */
  own?: boolean;
  quota?: string;
  extra?: string[];
  typed?: Record<string, Record<string, string>>;
};

const CLASS = { board: "CBSE", school: "Model Senior Secondary School", year: "2026", percentage: "91.40" };

/** Seeds the applications; the sealed values named in `sealed` are sealed for the profile the application belongs to. */
export async function seedCases(cases: Case[], opts: { message?: string; mine?: string[] } = {}): Promise<void> {
  const seed: ScrutinySeed = { message: opts.message, mine: opts.mine, cases: [] };
  for (const c of cases) {
    const leadId = randomUUID();
    const typed: Record<string, Record<string, unknown>> = {
      class_10: CLASS,
      class_12: { ...CLASS, year: "2026", subjects: [{ name: "Physics", marks: 88, out_of: 100 }, { name: "Mathematics", marks: 93, out_of: 100 }] },
      photo: {},
      category_certificate: { category: "obc_ncl", category_certificate_no: await seal(leadId, "category_certificate_no", "OBC/2024/0418") },
      ...(c.typed ?? {}),
    };
    seed.cases.push({
      leadId, typed, hoursAgo: c.hoursAgo, status: c.status, mandatory: c.mandatory, quota: c.quota,
      application: {
        number: c.number, name: c.name, dob: c.dob ?? "2007-03-14", ...(c.own ? {} : { owner: randomUUID() }),
        required: [
          { type: "class_10", for: "all" }, { type: "class_12", for: "all" }, { type: "photo", for: "all" },
          ...(c.extra ?? []).map((type) => ({ type, for: "if_applies" })),
        ].filter((r) => r.for !== "all" || c.documents.some((d) => d.type === r.type)),
      },
      documents: await Promise.all(c.documents.map(file)),
    });
  }
  await fetch(`${FAKE}/__test/scrutiny-seed`, { method: "POST", body: JSON.stringify(seed) });
}

export const scrutinyState = async (): Promise<{ looks: { fn: string; type: string | null }[]; asked: { type: string; open: boolean }[]; cases: Record<string, { status: string }> }> =>
  (await fetch(`${FAKE}/__test/scrutiny-state`)).json() as never;
export const decidedByAnother = (documentId: string, status: "verified" | "rejected") => fetch(`${FAKE}/__test/scrutiny-decided?document=${documentId}&status=${status}`);
