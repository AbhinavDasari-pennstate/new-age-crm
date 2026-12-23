import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FIXED_FIELDS, OWN_KEY, OWN_TYPES, type FixedField } from "./lists";
import { SAMPLE_FORM } from "./sample";

// The code and the database each keep the list of fixed fields and the types of own questions. The database refuses any
// other, so a list that drifts is a form that fails while an applicant fills it. These tests read the migration.
const sql = readFileSync(new URL("../../../../supabase/migrations/20261223110100_application_forms.sql", import.meta.url), "utf8");
const body = sql.slice(sql.indexOf("create function app.form_fields()"), sql.indexOf("-- What is wrong with a {en, hi} text"));

const words = (s: string): string[] => [...s.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1] as string);
const tuples = (from: string): string[][] => [...from.matchAll(/\(('[^()]*(?:\[[^\]]*\])?[^()]*)\)/g)].map((m) => words(m[1] as string));

/** app.form_fields, rebuilt from its text: the rows written out, then the guardians and the class 10 and 12 records it crosses. */
function fromSql(): FixedField[] {
  const out: FixedField[] = [];
  const written = /\('([a-z0-9_]+)', '([a-z_]+)', '(applicants|applications|applicant_sensitive|academic_records)', '([a-z0-9_]+)', (null(?:::text)?|'[a-z0-9_]+'), (true|false), (null(?:::text\[\])?|array\[[^\]]*\]), (true|false)\)/g;
  for (const m of body.matchAll(written)) {
    const [, key, type, target, column, relation, sealed, options, may] = m as unknown as string[];
    out.push({
      key, type, target, column, relation: relation!.startsWith("null") ? null : words(relation!)[0]!, sealed: sealed === "true",
      options: options!.startsWith("null") ? null : words(options!), mayRequire: may === "true",
    } as FixedField);
  }
  const relations = words(/from \(values (.*)\) p\(rel\)/.exec(body)![1]!);
  const guardianColumns = tuples(/cross join \(values ([\s\S]*?)\) f\(suffix, type, col, sealed\)/.exec(body)![1]!);
  const sealedSuffixes = [.../\('([a-z]+)', '[a-z]+', '[a-z_]+', true\)/g[Symbol.matchAll](body)].map((m) => m[1]);
  for (const rel of relations) {
    for (const [suffix, type, column] of guardianColumns) {
      out.push({ key: `${rel}_${suffix}`, type, target: "guardians", column, relation: rel, sealed: sealedSuffixes.includes(suffix), options: null, mayRequire: true } as FixedField);
    }
  }
  const kinds = tuples(/from \(values (.*)\) p\(prefix, kind\)/.exec(body)![1]!);
  const recordColumns = tuples(/cross join \(values ((?:(?!cross join)[\s\S])*?)\) f\(suffix, type, col\)\r?\n/.exec(body)![1]!);
  for (const [prefix, kind] of kinds) {
    for (const [suffix, type, column] of recordColumns) {
      out.push({ key: `${prefix}_${suffix}`, type, target: "academic_records", column, relation: kind, sealed: false, options: null, mayRequire: true } as FixedField);
    }
  }
  return out;
}

const byKey = (a: FixedField, b: FixedField): number => a.key.localeCompare(b.key);

describe("the fields of an application form, in the code and in the database", () => {
  it("are the same list: key, type, place, sealed, options and whether a form may require it", () => {
    expect(FIXED_FIELDS).toHaveLength(49);
    expect(fromSql().sort(byKey)).toEqual([...FIXED_FIELDS].sort(byKey));
  });

  it("allow the same types and keys for a college's own question", () => {
    expect(words(/v_type not in \(([^)]*)\)/.exec(sql)![1]!)).toEqual([...OWN_TYPES]);
    expect(sql).toContain(`v_key ~ '${OWN_KEY.source}'`);
  });
});

describe("the sample form for tests", () => {
  it("asks only fields that exist, and each condition points at an earlier field", () => {
    const fields = SAMPLE_FORM.sections.flatMap((s) => s.fields);
    const known = new Set(FIXED_FIELDS.map((f) => f.key));
    for (const [at, f] of fields.entries()) {
      expect(known.has(f.key) || OWN_KEY.test(f.key), f.key).toBe(true);
      if (f.show_if) expect(fields.slice(0, at).map((x) => x.key)).toContain(f.show_if.field);
    }
    expect(fields.filter((f) => OWN_KEY.test(f.key))).toHaveLength(3);
  });
});
