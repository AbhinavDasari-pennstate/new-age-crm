import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// The design gallery shows both shells and every core component. Each page is checked in light and
// dark, English and Hindi, in both projects (390 and 1440): no axe violations, no sideways scroll,
// and every control at least 44px in both directions.
// ci-selftest points SMOKE_URL at a single bad page; the gallery is not part of that run.
test.skip(!!process.env.SMOKE_URL, "SMOKE_URL runs the smoke test only");

// The app's own address, so a run on other ports (E2E_APP_PORT) reaches its own server.
const base = `http://127.0.0.1:${process.env.E2E_APP_PORT ?? "3100"}/design`;
const variants = ["light-en", "light-hi", "dark-en", "dark-hi"];
const pages = ["", "/staff", "/seats", "/portal", "/start"];

for (const variant of variants) {
  for (const path of pages) {
    test(`gallery ${variant}${path || "/components"} is accessible, fits and has 44px targets`, async ({ page }) => {
      await page.goto(`${base}/${variant}${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(0);

      const small = await page.evaluate(() => {
        const found: string[] = [];
        for (const el of document.querySelectorAll("a, button, input, select, textarea, summary")) {
          const own = el.getBoundingClientRect();
          // Skip what is not rendered, and the skip link, which is a 1px clip until focused.
          if (own.width <= 1 || own.height <= 1) continue;
          // A text field's target is its visible box, which may be a wrapper around the input.
          const box = el.tagName === "INPUT" ? (el.closest("label, div") ?? el).getBoundingClientRect() : own;
          if (box.width < 44 || box.height < 44) {
            const name = (el.textContent || el.getAttribute("aria-label") || el.getAttribute("name") || "").trim().slice(0, 40);
            found.push(`${el.tagName.toLowerCase()} "${name}" ${Math.round(box.width)}x${Math.round(box.height)}`);
          }
        }
        return found;
      });
      expect(small, "tap targets under 44px").toEqual([]);

      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    });
  }
}

test("a margin row opens in place and closes the row that was open", async ({ page }) => {
  await page.goto(`${base}/light-en/staff`);
  const aarav = page.getByRole("button", { name: /Aarav Sharma/ });
  const sneha = page.getByRole("button", { name: /Sneha Reddy/ });
  await expect(aarav).toHaveAttribute("aria-expanded", "true");
  await sneha.click();
  await expect(sneha).toHaveAttribute("aria-expanded", "true");
  await expect(aarav).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("The WhatsApp reply window closes at 11:20 am.")).toBeVisible();
});

test("the portal language switch is a plain link to the Hindi page", async ({ page }) => {
  await page.goto(`${base}/light-en/portal`);
  await page.getByRole("link", { name: "हिन्दी" }).click();
  await expect(page).toHaveURL(/\/design\/light-hi\/portal$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("आरव का आवेदन");
  await expect(page.locator("[lang=hi]").first()).toBeVisible();
});
