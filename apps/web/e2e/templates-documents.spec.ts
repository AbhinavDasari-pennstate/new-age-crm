// R2-M5: the college writes its own message about documents in Setup, Templates.
import { expect, test } from "@playwright/test";
import { backendState, resetBackend, signInAndEnrol } from "./support/helpers";
import { expectFits, shot } from "./support/look";

test.beforeEach(resetBackend);

const ASK = "Your college needs a document from you. Sign in to see which one. Ref {{ref}}";

test("the message about documents says which address to paste and is saved for application processing", async ({ page }, info) => {
  await signInAndEnrol(page);
  await page.goto("/staff/setup/templates/new");
  await expect(page.getByText("A service text with no values.")).toBeHidden();
  await page.getByLabel("The system uses it for").selectOption({ label: "Asking for documents" });
  await expect(page.getByRole("main")).toContainText(/A service text with no values\. Name no document in it: say to sign in, and paste this address:\s*http.*\/account\/documents/);
  await expectFits(page);
  // The chosen use and its sentence are lost on a reload, so each look chooses again.
  for (const [scheme, lang] of [["light", "en"], ["dark", "hi"]] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(`/staff/setup/templates/new?lang=${lang}`);
    await page.locator("select[name=system_use]").selectOption("document_deficiency");
    await expectFits(page);
    await shot(page, info, `templates-documents-use-${scheme}-${lang}`);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/staff/setup/templates/new?lang=en");
  await page.getByLabel("The system uses it for").selectOption({ label: "Asking for documents" });
  await page.getByLabel("Code", { exact: true }).fill("documents_ask");
  await page.getByLabel("Name", { exact: true }).fill("Documents asked for");
  await page.getByLabel("Text", { exact: true }).fill(ASK);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status")).toContainText("saved", { ignoreCase: true });
  const saved = (await backendState()).templates.find((t: { code: string }) => t.code === "documents_ask");
  expect(saved).toMatchObject({ system_use: "document_deficiency", category: "utility", consent_purpose: "application_processing", variable_count: 0 });
});
