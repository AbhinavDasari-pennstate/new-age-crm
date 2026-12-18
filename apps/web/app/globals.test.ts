import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

// The custom properties declared inside the block that starts at `open`, as name -> value.
function props(open: string): Record<string, string> {
  const start = css.indexOf(open);
  if (start < 0) throw new Error(`no block starts with ${open}`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+|color-scheme):\s*([^;]+);/g)].map((m) => [m[1] as string, (m[2] as string).replace(/\s*\/\*.*?\*\//g, "").trim()]));
}

describe("dark theme", () => {
  const attr = props('[data-theme="dark"] {');
  const media = props(':root:not([data-theme="light"]) {');
  it("is declared twice, once for the data-theme attribute and once for a phone set to dark, with the same values", () => {
    expect(Object.keys(attr).length).toBeGreaterThan(20);
    expect(media).toEqual(attr);
  });
  it("is only taken from the browser's preference when the page has not chosen light", () => {
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\)/);
  });
});
