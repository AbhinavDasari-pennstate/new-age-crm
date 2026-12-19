import { afterEach, describe, expect, it, vi } from "vitest";
import { dpoFooter } from "./privacy-server";

afterEach(() => vi.unstubAllEnvs());

describe("dpoFooter", () => {
  it("closes a reply in both languages: the person may read it in either, whatever language the desk was in", () => {
    vi.stubEnv("DPO_NAME", "Dr Rao");
    vi.stubEnv("DPO_EMAIL", "dpo@college.test");
    vi.stubEnv("DPO_PHONE", "+91 80 5555 0100");
    const footer = dpoFooter();
    expect(footer.split("\n")).toEqual([
      "Data Protection Officer: Dr Rao, dpo@college.test, +91 80 5555 0100",
      "डेटा संरक्षण अधिकारी: Dr Rao, dpo@college.test, +91 80 5555 0100",
    ]);
  });

  it("is empty on a server with no DPO set", () => {
    vi.stubEnv("DPO_NAME", "");
    expect(dpoFooter()).toBe("");
  });
});
