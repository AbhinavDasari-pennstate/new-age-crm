import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SUPABASE_REGION, SUPABASE_TIERS } from "../src/supabase-environments";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

describe("Supabase tiers", () => {
  it("keeps every project in Mumbai", () => expect(SUPABASE_REGION).toBe("ap-south-1"));

  it("resets the shared preview project nightly, on synthetic data, on the schedule the workflow uses", () => {
    const p = SUPABASE_TIERS.preview;
    expect(p).toMatchObject({ projects: "shared", data: "synthetic" });
    expect(p.resetCron).toBeDefined();
    expect(read("../../.github/workflows/preview-reset.yml")).toContain(`cron: "${p.resetCron}"`);
  });

  it("gives staging synthetic data at production scale: 50,000 leads", () => {
    expect(SUPABASE_TIERS.staging).toMatchObject({ data: "synthetic", seedLeads: 50_000 });
  });

  it("puts production in its own org, one project per college, with the break-glass owner and no other member", () => {
    const prod = SUPABASE_TIERS.production;
    expect(prod).toMatchObject({ projects: "per-college", data: "real", orgMembers: { owners: 1, others: 0 } });
    expect(prod.org).not.toBe(SUPABASE_TIERS.staging.org);
    expect(prod.org).not.toBe(SUPABASE_TIERS.preview.org);
  });

  it("allows migrations from CI only, in every tier", () => {
    for (const t of Object.values(SUPABASE_TIERS)) expect(t.migrationsFrom).toBe("ci");
  });

  it("runs pgaudit in production only, through a script the deploy applies", () => {
    expect(Object.entries(SUPABASE_TIERS).filter(([, t]) => t.pgaudit).map(([n]) => n)).toEqual(["production"]);
    const sql = read("../supabase/production-pgaudit.sql");
    expect(sql).toMatch(/create extension if not exists pgaudit/i);
    expect(sql).toMatch(/alter role postgres set pgaudit\.log = 'read, write, ddl, role'/);
    expect(sql).toMatch(/pgaudit\.log_parameter = 'off'/);
    expect(read("../scripts/deploy-env.sh")).toContain("infra/supabase/production-pgaudit.sql");
  });

  it("applies pgaudit only for production in the deploy script", () => {
    const script = read("../scripts/deploy-env.sh");
    expect(script).toMatch(/if \[ "\$ENVIRONMENT" = "production" \]; then\s+psql[^\n]*production-pgaudit\.sql/);
  });
});
