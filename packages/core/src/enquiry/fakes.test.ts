import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { maskEmail, maskPhone } from "../crypto/contact";
import { FakeContactProtector } from "./fakes";

// The database refuses a mask of the wrong shape (app.leads, leads_phone_masked_shape and leads_email_masked_shape). A stand-in
// that wrote another shape passed every test that never reached the database and failed the flow tests in CI (R1-M7). This reads
// the two patterns out of the migration itself, so the stand-in cannot drift from them.
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const migration = readFileSync(join(root, "supabase/migrations/20261219200100_lead_work_tables.sql"), "utf8");
const pattern = (column: "phone" | "email"): RegExp[] => {
  const line = migration.split("\n").find((l) => l.includes(`leads_${column}_masked_shape`)) ?? "";
  return [...line.matchAll(/~ '([^']+)'/g)].map((m) => new RegExp((m[1] ?? "").replaceAll("[:space:]", "\\s")));
};
const accepted = (column: "phone" | "email", value: string): boolean => pattern(column).some((re) => re.test(value));

describe("FakeContactProtector", () => {
  it("reads the shapes the database enforces from the migration", () => {
    expect(pattern("phone")).toHaveLength(2);
    expect(pattern("email")).toHaveLength(1);
    expect(accepted("email", "a***@x.example")).toBe(false);
    expect(accepted("email", "a***@x***.example")).toBe(true);
    expect(accepted("phone", "98xxxxxx01")).toBe(true);
  });

  it("writes masks the database accepts, and the ones the real protector writes", async () => {
    const p = await new FakeContactProtector().protect("lead-1", { phone: "+919876543210", email: "Meera.Rao@Example.co.in" });
    expect(accepted("phone", p.phone_masked ?? "")).toBe(true);
    expect(accepted("email", p.email_masked ?? "")).toBe(true);
    expect(p.phone_masked).toBe(maskPhone("+919876543210"));
    expect(p.email_masked).toBe(maskEmail("Meera.Rao@Example.co.in"));
  });

  it("writes no mask for a contact it was not given", async () => {
    const p = await new FakeContactProtector().protect("lead-1", { phone: "+919876543210" });
    expect(p.email_masked).toBeNull();
    expect(p.email_bidx).toBeNull();
  });
});
