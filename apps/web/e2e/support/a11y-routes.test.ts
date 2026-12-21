import { readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { routes } from "./a11y-routes";

test("every R1 page is in the two-theme axe suite", () => {
  const pages = readdirSync(new URL("../../app/", import.meta.url), { recursive: true, encoding: "utf8" })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => /(^|\/)page\.tsx$/.test(path) && !path.startsWith("design/"))
    .map((path) => "/" + path.replace(/\/?page\.tsx$/, ""));
  expect(Object.values(routes).flat().sort()).toEqual(pages.sort());
});
