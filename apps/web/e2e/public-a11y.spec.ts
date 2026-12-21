import { expect, test } from "@playwright/test";
import { expectAccessible, resetBackend } from "./support/helpers";

test.beforeEach(resetBackend);

const PAGES = ["/", "/programmes", "/programmes/bsc-physics", "/programmes/ma-english", "/privacy", "/accessibility", "/enquire", "/enquire/taken", "/parent/start?r=0123456789abcdef"];

// Roadmap R1-M6: axe clean on every public page, in both themes, in both languages. The theme comes from the phone's setting
// (prefers-color-scheme), the way a visitor gets it, not from an attribute.
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"]) {
    for (const p of PAGES) {
      test(`${p} in ${lang}, ${scheme}, has no axe violations, no sideways scroll and no small tap targets`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(`${p}${p.includes("?") ? "&" : "?"}lang=${lang}`, { waitUntil: "networkidle" });
        await expectAccessible(page);
      });
    }
  }
}

test("the theme follows the phone's setting with no script and no stored choice", async ({ page }) => {
  const bg = async (scheme: "light" | "dark") => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/", { waitUntil: "networkidle" });
    return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  };
  const light = await bg("light");
  const dark = await bg("dark");
  expect(light).not.toBe(dark);
  const lum = (c: string) => (c.match(/\d+/g) ?? []).slice(0, 3).reduce((a, n) => a + Number(n), 0);
  expect(lum(dark)).toBeLessThan(lum(light));
  expect(await page.evaluate(() => ({ attr: document.documentElement.getAttribute("data-theme"), stored: { ...localStorage } }))).toEqual({ attr: null, stored: { "app-visits": "2" } });
});
