import { describe, expect, it } from "vitest";
import { isJob, runJob, runTurning18 } from "./jobs";

describe("the worker's jobs", () => {
  it("knows the one job by name and nothing else", () => {
    expect(isJob("turning18")).toBe(true);
    expect(isJob("sendmail")).toBe(false);
    expect(isJob(undefined)).toBe(false);
  });
  it("says how to use it for an unknown name, and runs nothing", async () => {
    expect(await runJob("sendmail", {})).toEqual({ usage: expect.stringMatching(/^usage: worker <turning18>/) });
    expect(await runJob(undefined, {})).toHaveProperty("usage");
  });
  it("names what is missing, never a value, when it is not set up", async () => {
    await expect(runTurning18({})).rejects.toThrow("Missing configuration: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY");
    await expect(runTurning18({ SUPABASE_URL: "https://x.example" })).rejects.toThrow("Missing configuration: SUPABASE_SERVICE_ROLE_KEY");
  });
  it("refuses a date that is not a date before it calls anything", async () => {
    await expect(runTurning18({ SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SERVICE_ROLE_KEY: "k" }, "tomorrow")).rejects.toThrow(/YYYY-MM-DD/);
  });
});
