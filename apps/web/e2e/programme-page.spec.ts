import { expect, test } from "@playwright/test";
import { resetBackend } from "./support/helpers";

test.beforeEach(resetBackend);

test("a fee amount sits on the fee's own row, on one line, so it never wraps in a narrow margin", async ({ page }) => {
  await page.goto("/programmes/bsc-physics");
  const amount = page.getByText("₹2,500 a semester");
  const label = page.getByText("Examination", { exact: true });
  await expect(amount).toBeVisible();
  const a = await amount.boundingBox();
  const l = await label.boundingBox();
  expect(a?.height ?? 99, "the amount wrapped").toBeLessThan(32);
  expect(Math.abs((a?.y ?? 0) + (a?.height ?? 0) / 2 - ((l?.y ?? 0) + (l?.height ?? 0) / 2)), "the amount is not on the label's row").toBeLessThan(8);
  // Right aligned, to the edge of the column the label starts.
  expect((a?.x ?? 0) + (a?.width ?? 0)).toBeGreaterThan((l?.x ?? 0) + (l?.width ?? 0));
});

test("a Hindi page shows no English where the college wrote Hindi, and ends its sentences with the danda", async ({ page }) => {
  await page.goto("/programmes/bsc-physics?lang=hi");
  await expect(page.getByText("प्रवेश कैसे तय होता है: कक्षा 12 के अंक")).toBeVisible();
  await expect(page.getByText("How admission is decided")).toHaveCount(0);
  await expect(page.getByText("मेरिट छात्रवृत्ति।")).toBeVisible();
  await expect(page.getByText(/।\s*अवधि:/)).toBeVisible();
  await expect(page.getByText("This device")).toHaveCount(0);
  await expect(page.getByText(/वे इसी डिवाइस पर रहते हैं/)).toBeVisible();
  await page.goto("/programmes/bsc-physics");
  await expect(page.getByText("How admission is decided: Class 12 marks")).toBeVisible();
  await expect(page.getByText("Merit scholarship.")).toBeVisible();
  await expect(page.getByText(/They stay on this device: nothing is sent anywhere\./)).toBeVisible();
});

test("the programmes list ends its first phrase with the danda in Hindi and a full stop in English", async ({ page }) => {
  await page.goto("/programmes?lang=hi");
  await expect(page.getByText(/स्नातक।\s/).first()).toBeVisible();
  await expect(page.getByText(/स्नातक\.\s/)).toHaveCount(0);
  await page.goto("/programmes");
  await expect(page.getByText(/Undergraduate\.\s/).first()).toBeVisible();
});
