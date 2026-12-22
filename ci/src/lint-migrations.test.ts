import { describe, expect, it } from "vitest";
import { lintMigrations } from "./lint-migrations";

const lint = (sql: string, name = "20260102000000_change.sql", more: { name: string; sql: string }[] = []) =>
  lintMigrations([...more, { name, sql }]);
const rules = (sql: string, name?: string, more?: { name: string; sql: string }[]) =>
  lint(sql, name, more).map((f) => f.rule);

describe("view-security-invoker", () => {
  it("flags a view without security_invoker", () => {
    expect(rules("create view api.v as select 1;")).toEqual(["view-security-invoker"]);
    expect(rules("CREATE OR REPLACE VIEW v (a) AS SELECT 1")).toEqual(["view-security-invoker"]);
  });
  it("flags a view that turns security_invoker off", () => {
    expect(rules("create view v with (security_invoker = false) as select 1;")).toEqual(["view-security-invoker"]);
    expect(rules("alter view v set (security_invoker = off);")).toEqual(["view-security-invoker"]);
  });
  it("accepts security_invoker on, in any option order", () => {
    expect(rules("create view v with (security_invoker = true) as select 1;")).toEqual([]);
    expect(rules("create view v with (security_barrier, security_invoker=on) as select 1;")).toEqual([]);
    expect(rules("create view v with (security_invoker) as select 1;")).toEqual([]);
  });
  it("checks a view created inside a function body", () => {
    const sql = "create function f() returns void language plpgsql as $$ begin execute 'create view v as select 1'; end $$;";
    expect(rules(sql)).toEqual(["view-security-invoker"]);
  });
  it("ignores comments and does not treat a materialized view as a plain view", () => {
    expect(rules("-- create view v as select 1;\nselect 1;")).toEqual([]);
    expect(rules("create materialized view private.m as select 1;")).toEqual([]);
  });
});

describe("matview-exposed-schema", () => {
  it("flags a materialized view in api, public or unqualified", () => {
    expect(rules("create materialized view api.m as select 1;")).toEqual(["matview-exposed-schema"]);
    expect(rules('create materialized view "public"."m" as select 1;')).toEqual(["matview-exposed-schema"]);
    expect(rules("create materialized view if not exists m as select 1;")).toEqual(["matview-exposed-schema"]);
  });
  it("flags moving a materialized view into an exposed schema", () => {
    expect(rules("alter materialized view private.m set schema api;")).toEqual(["matview-exposed-schema"]);
  });
  it("accepts a materialized view in a private schema", () => {
    expect(rules("create materialized view private.m as select 1;")).toEqual([]);
  });
});

describe("grant-protected-table and rls-disabled-protected-table", () => {
  it("flags grants on P2 and P3 tables", () => {
    expect(rules("grant select on leads to authenticated;")).toEqual(["grant-protected-table"]);
    expect(rules("GRANT SELECT, UPDATE ON TABLE public.leads, public.payments TO anon;")).toEqual(["grant-protected-table"]);
    expect(rules('grant select (name) on "api"."applicant_sensitive" to authenticated;')).toEqual(["grant-protected-table"]);
  });
  it("flags every protected table name", () => {
    for (const t of ["leads", "lead_contact", "lead_sensitive", "applicants", "applicant_sensitive", "guardians", "academic_records", "documents", "interactions", "payments"]) {
      expect(rules(`grant select on ${t} to authenticated;`)).toEqual(["grant-protected-table"]);
    }
  });
  // The R2 tables of class P2 or P3 in rbac.yaml (blueprint 2.2 and 2.3; R2-M1).
  it("flags a grant, or RLS turned off, on every R2 table that holds P2 or P3 data", () => {
    for (const t of ["applicants", "applicant_sensitive", "guardians", "academic_records", "applications", "application_status_history", "documents", "offers", "payments", "refunds", "merit_list_entries", "waitlist_entries", "seat_allocations"]) {
      expect(rules(`grant select on app.${t} to authenticated;`), t).toEqual(["grant-protected-table"]);
      expect(rules(`alter table app.${t} disable row level security;`), t).toEqual(["rls-disabled-protected-table"]);
    }
  });
  it("allows grants on other tables and on functions", () => {
    expect(rules("grant select on colleges to authenticated;")).toEqual([]);
    expect(rules("grant execute on function api.get_lead(uuid) to authenticated;")).toEqual([]);
    expect(rules("revoke all on leads from authenticated;")).toEqual([]);
  });
  it("flags disabling RLS on a protected table", () => {
    expect(rules("alter table public.leads disable row level security;")).toEqual(["rls-disabled-protected-table"]);
    expect(rules("alter table only leads no force row level security;")).toEqual(["rls-disabled-protected-table"]);
    expect(rules("alter table colleges disable row level security;")).toEqual([]);
  });
});

describe("drop-column-two-step", () => {
  const step1 = {
    name: "20260101000000_deprecate_old_col.sql",
    sql: "comment on column public.colleges.old_col is 'deprecated: no longer read, dropped later';",
  };
  const drop = "alter table public.colleges drop column old_col;";

  it("flags a drop column with no two-step marker", () => {
    expect(rules(drop)).toEqual(["drop-column-two-step"]);
  });
  it("flags a marker that names a file that does not exist", () => {
    expect(rules(`-- two-step: 20260101000000_missing.sql\n${drop}`)).toEqual(["drop-column-two-step"]);
  });
  it("flags a marker whose earlier migration does not deprecate that column", () => {
    const other = { name: step1.name, sql: "select 1;" };
    expect(rules(`-- two-step: ${step1.name}\n${drop}`, undefined, [other])).toEqual(["drop-column-two-step"]);
  });
  it("flags a marker that points at a later or the same migration", () => {
    expect(rules(`-- two-step: 20260102000000_change.sql\n${drop}`, undefined, [step1])).toEqual(["drop-column-two-step"]);
  });
  it("accepts a drop after an earlier migration deprecated the column", () => {
    expect(rules(`-- two-step: ${step1.name}\n${drop}`, undefined, [step1])).toEqual([]);
  });
  it("checks each column in a multi-column drop", () => {
    const sql = `-- two-step: ${step1.name}\nalter table colleges drop column old_col, drop column if exists other_col;`;
    expect(lint(sql, undefined, [step1])).toHaveLength(1);
  });
});

describe("findings", () => {
  it("report the file and the line of the statement", () => {
    const [f] = lint("select 1;\n\ncreate view v as select 1;", "20260103000000_x.sql");
    expect(f).toMatchObject({ file: "20260103000000_x.sql", line: 3, rule: "view-security-invoker" });
  });
  it("pass a clean migration set", () => {
    expect(rules("create table colleges (id uuid primary key);")).toEqual([]);
  });
});
