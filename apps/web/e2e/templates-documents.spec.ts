// R2-M5: the college writes its own message about documents in Setup, Templates.
import { expect, test } from "@playwright/test";
import { backendState, resetBackend, signInAndEnrol } from "./support/helpers";
import { expectFits, shot } from "./support/look";

test.beforeEach(resetBackend);

test("the message about documents says which address to paste and is saved for application processing", async ({ page }, info) => {
  await signInAndEnrol(page);
  await page.goto("/staff/setup/templates");
  const add = page.locator("details").last();
  await add.locator("summary").click();
  await expect(add.getByText("A utility text with no values.")).toBeHidden();
  await add.getByLabel("The system uses it for").selectOption({ label: "Documents asked for again or missing" });
  await expect(add).toContainText(/A utility text with no values\. Name no document in it: say to sign in, and paste this address:\s*http.*\/account\/documents/);
  await add.getByLabel("Code", { exact: true }).fill("documents_ask");
  await add.getByLabel("Name", { exact: true }).fill("Documents asked for");
  await add.locator("textarea[name=body]").fill("Your college needs a document from you. Sign in to see which one.");
  await expectFits(page);
  // The chosen use and its sentence are lost on a reload, so each look chooses again.
  for (const [scheme, lang] of [["light", "en"], ["dark", "hi"]] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(`/staff/setup/templates?lang=${lang}`);
    const form = page.locator("details").last();
    await form.locator("summary").click();
    await form.locator("select[name=system_use]").selectOption("document_deficiency");
    await expectFits(page);
    await shot(page, info, `templates-documents-use-${scheme}-${lang}`);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/staff/setup/templates?lang=en");
  const again = page.locator("details").last();
  await again.locator("summary").click();
  await again.getByLabel("The system uses it for").selectOption({ label: "Documents asked for again or missing" });
  await again.getByLabel("Code", { exact: true }).fill("documents_ask");
  await again.getByLabel("Name", { exact: true }).fill("Documents asked for");
  await again.locator("textarea[name=body]").fill("Your college needs a document from you. Sign in to see which one.");
  await again.getByRole("button", { name: "Add a template" }).click();
  await expect(page.getByRole("status")).toContainText("saved", { ignoreCase: true });
  const saved = (await backendState()).templates.find((t: { code: string }) => t.code === "documents_ask");
  expect(saved).toMatchObject({ system_use: "document_deficiency", category: "utility", consent_purpose: "application_processing", variable_count: 0 });
});
