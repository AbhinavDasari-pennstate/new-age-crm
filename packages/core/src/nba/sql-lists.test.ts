import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { IMPORT_REASONS } from "../imports/check";
import { DEFAULT_RULESET, DISMISS_REASONS, NBA_RULES } from "./index";

// The code and the database each keep a copy of the same few lists (the rule names, the reasons a suggestion is turned down, the reasons a
// row is left out of an import, the default rules, the ranges of the settings). The database refuses any other word, so a list that
// drifts is a screen that fails at the worst time. These tests read the migrations and keep the copies the same.

const read = (name: string): string => readFileSync(new URL(`../../../../supabase/migrations/${name}`, import.meta.url), "utf8");
const tables = read("20261219500100_my_day_tables.sql");
const api = read("20261219500200_my_day_api.sql");
// R2-M3 added two rules and a setting: the later definitions of the check, the guard and the rules in force are the ones that hold.
const later = read("20261224120000_my_day_drafts.sql");
// The reasons a row of an import may be left out for were widened by R1-M13 (an Aadhaar number in the row): the later definition of the guard is the one in force.
const importGuard = read("20261220100500_import_aadhaar_reason.sql");

/** The words of the first `array[...]` or `in (...)` list that follows `anchor`. */
const wordsAfter = (text: string, anchor: string): string[] => {
  const at = text.indexOf(anchor);
  if (at < 0) throw new Error(`not found in the migration: ${anchor}`);
  const rest = text.slice(at + anchor.length);
  const m = /[[(]([^\])]*)[\])]/.exec(rest);
  if (!m) throw new Error(`no list after: ${anchor}`);
  return [...(m[1] as string).matchAll(/'([a-z_]+)'/g)].map((x) => x[1] as string);
};

describe("the lists the database and the code share", () => {
  it("the six rules", () => {
    expect(wordsAfter(later, "check (rule_code in")).toEqual([...NBA_RULES]);
    expect(wordsAfter(later, "(r ->> 'code') <> all (array")).toEqual([...NBA_RULES]);
  });

  it("the reasons a suggestion is turned down", () => {
    expect(wordsAfter(tables, "reason text not null check (reason in")).toEqual([...DISMISS_REASONS]);
  });

  it("the reasons a row is left out of an import", () => {
    expect(wordsAfter(importGuard, "(e ->> 'reason') <> all (array")).toEqual([...IMPORT_REASONS]);
  });

  it("the rules in force before a college publishes its own", () => {
    const m = /select '(\[.*?\])'::jsonb as rules,\s*'(\{.*?\})'::jsonb as params/s.exec(later);
    expect(m).not.toBeNull();
    expect(JSON.parse((m as RegExpExecArray)[1] as string)).toEqual(DEFAULT_RULESET.rules);
    expect(JSON.parse((m as RegExpExecArray)[2] as string)).toEqual(DEFAULT_RULESET.params);
  });

  it("the range of each setting", () => {
    // call_after_hours 1 to 72, the others 1 to 30: the guard says "else 30" for everything but the first.
    expect(later).toContain("v_hi := case k when 'call_after_hours' then 72 else 30 end");
    expect(later).toContain("v_lo := 1;");
    expect(DEFAULT_RULESET.params).toEqual({ call_after_hours: 2, quiet_days: 3, dismiss_days: 3, remind_days: 3 });
  });
});
