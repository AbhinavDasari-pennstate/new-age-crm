import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadModel } from "./model";
import { apiExpectation, principals } from "./oracle";
import { probeMismatches, type Observation } from "./probe";

const model = loadModel(readFileSync(new URL("../../../../rbac.yaml", import.meta.url), "utf8"));
const exact = (): Observation[] => principals().map((p) => ({ principal: p.label, ...apiExpectation(model, p) }));

describe("probeMismatches", () => {
  it("accepts exactly what the matrix allows", () => {
    expect(probeMismatches(model, exact())).toEqual([]);
  });

  it("names a counsellor who sees the other team's lead", () => {
    const seen = exact().map((o) => (o.principal === "CNS_A aal2" ? { ...o, listLeads: "L1,L3,L4" } : o));
    expect(probeMismatches(model, seen)).toEqual(['[probe-mismatch] CNS_A aal2: rpc/list_leads returned "L1,L3,L4", the matrix allows "L1,L4"']);
  });

  it("names an anonymous caller who got through", () => {
    const seen = exact().map((o) => (o.principal === "ANON" ? { ...o, whoami: "none" } : o));
    expect(probeMismatches(model, seen)).toEqual(['[probe-mismatch] ANON: rpc/whoami returned "none", the matrix allows "denied"']);
  });

  it("fails when a principal was never probed, so a skipped loop cannot pass", () => {
    const seen = exact().filter((o) => o.principal !== "TC aal2");
    expect(probeMismatches(model, seen)).toEqual(["[probe-mismatch] TC aal2: observed 0 times, expected once"]);
    expect(probeMismatches(model, [])).toHaveLength(principals().length);
  });

  it("knows what each kind of caller is called by api.whoami", () => {
    const kinds = Object.fromEntries(principals().map((p) => [p.label, apiExpectation(model, p).whoami]));
    expect(kinds).toMatchObject({ "DIR aal1": "staff", APL: "account_holder", NOBODY: "none", "STAFF_X aal2": "none", ANON: "denied" });
  });
});
