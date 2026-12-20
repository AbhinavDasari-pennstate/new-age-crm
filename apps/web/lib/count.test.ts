import { expect, test } from "vitest";
import { fmtCount } from "./count";

test("counts use Indian digit grouping", () => {
  expect(fmtCount(1234567)).toBe("12,34,567");
  expect(fmtCount(999)).toBe("999");
  expect(fmtCount(100000)).toBe("1,00,000");
});
