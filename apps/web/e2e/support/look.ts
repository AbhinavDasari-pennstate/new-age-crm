import { join } from "node:path";
import { test, type Page, type TestInfo } from "@playwright/test";
import { expectAccessible } from "./helpers";

// What the R1-M13 specs share (the same devices as privacy-self-service.spec.ts): a screenshot of a state for whoever judges the look (written to E2E_SHOTS_DIR when it
// is set), the accessibility check run in the widest fallback font, and one page visited in light and dark, English and Hindi.
export async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR;
  if (dir) await page.screenshot({ path: join(dir, `${info.project.name}-${name}.png`), fullPage: true });
}

// Verdana is wider than the faces a phone or a build machine falls back to until the web font has arrived, so a label or a margin note that fits here fits there.
export async function expectFits(page: Page): Promise<void> {
  const wide = await page.addStyleTag({ content: 'html { --font-sans: Verdana, "DejaVu Sans", sans-serif !important; }' });
  await expectAccessible(page);
  await wide.evaluate((el) => (el as Element).remove());
}

/** The page as it stands, in light and dark and English and Hindi: clean, fitting, photographed. Left in light, English. */
export async function lookEverywhere(page: Page, info: TestInfo, name: string): Promise<void> {
  const url = new URL(page.url());
  for (const scheme of ["light", "dark"] as const) {
    for (const lang of ["hi", "en"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      url.searchParams.set("lang", lang);
      await page.goto(url.pathname + url.search, { waitUntil: "networkidle" });
      await expectFits(page);
      await shot(page, info, `${name}-${scheme}-${lang}`);
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** The same, only when shots are being taken (E2E_SHOTS_DIR is set), so a state a spec only passes through is photographed in all four looks without making every CI run longer. */
export async function lookWhenShooting(page: Page, info: TestInfo, name: string): Promise<void> {
  if (!process.env.E2E_SHOTS_DIR) return;
  test.slow();
  await lookEverywhere(page, info, name);
}
