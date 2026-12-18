import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generateMatrix } from "./matrix";
import { loadModel, type Op } from "./model";
import { MOVES, TEMPLATES, expectation, moveExpectation, principals } from "./oracle";

const model = loadModel(readFileSync(new URL("../../../../rbac.yaml", import.meta.url), "utf8"));
const table = (name: string) => {
  const t = model.tables.find((x) => x.name === name);
  if (!t) throw new Error(`no table ${name}`);
  return t;
};
const run = (label: string, tableName: string, op: Op) => {
  const p = principals().find((x) => x.label === label);
  if (!p) throw new Error(`no principal ${label}`);
  return expectation(model, p, table(tableName), op).expected;
};

// These expectations are written by hand from the blueprint's access table (4.3), not computed from
// rbac.yaml, so a wrong cell in the YAML or a bug in the oracle fails here before it reaches the database.
describe("the oracle reads the blueprint correctly", () => {
  it("scopes each role's lead list: own, team, everything, queue, aggregate only", () => {
    expect(run("CNS_A aal2", "leads", "select")).toBe("L1,L4");
    expect(run("CNS_B aal2", "leads", "select")).toBe("L3");
    expect(run("TL_A aal2", "leads", "select")).toBe("L1,L2,L4,L6");
    expect(run("TL_B aal2", "leads", "select")).toBe("L3,L5");
    expect(run("TC aal2", "leads", "select")).toBe("L1,L5,L6"); // stage new, programme P1
    expect(run("LDR aal2", "leads", "select")).toBe(""); // the leader sees aggregates, not rows
    for (const who of ["DIR aal2", "ADM aal2", "DPO aal2"]) expect(run(who, "leads", "select")).toBe("L1,L2,L3,L4,L5,L6");
  });

  it("never lets anyone see the lead of the other tenant", () => {
    for (const p of principals()) for (const t of ["leads", "lead_contact", "lead_sensitive"]) expect(run(p.label, t, "select").split(",")).not.toContain("LX");
  });

  it("gives applicants and guardians only the leads they may view", () => {
    expect(run("APL", "leads", "select")).toBe("L1");
    expect(run("GRD", "leads", "select")).toBe("L4");
    expect(run("PAR_ADULT", "leads", "select")).toBe(""); // linked to an adult, but can_view is false
    for (const who of ["NOBODY", "ANON", "STAFF_X aal2"]) expect(run(who, "leads", "select")).toBe("");
  });

  it("asks staff for aal2 on contact details and on every lead change, not on the masked list", () => {
    expect(run("DIR aal1", "leads", "select")).toBe("L1,L2,L3,L4,L5,L6");
    expect(run("DIR aal1", "lead_contact", "select")).toBe("");
    expect(run("DIR aal2", "lead_contact", "select")).toBe("L1,L2,L3,L4,L5");
    expect(run("DIR aal1", "leads", "insert")).toBe("denied");
    expect(run("DIR aal2", "leads", "insert")).toBe("allowed");
    expect(run("DIR aal1", "leads", "update")).toBe("rows:0");
  });

  it("keeps sensitive details to the director and the person they describe", () => {
    expect(run("DIR aal2", "lead_sensitive", "select")).toBe("L1,L2,L3,L4,L5");
    expect(run("CNS_A aal2", "lead_sensitive", "select")).toBe("");
    expect(run("APL", "lead_sensitive", "select")).toBe("L1");
  });
});

describe("grants cannot be given to oneself, and the grant list is for administrators at aal2", () => {
  // Memberships of tenant one: ten (the eleventh belongs to the other college). Hand counted.
  it("lets the administrator change every membership except their own", () => {
    expect(run("ADM aal2", "memberships", "select").split(",")).toHaveLength(10);
    expect(run("ADM aal2", "memberships", "update")).toBe("rows:9");
    expect(run("ADM aal1", "memberships", "update")).toBe("rows:0");
    expect(run("DIR aal2", "memberships", "update")).toBe("rows:0");
  });
  it("lets the administrator add a membership for someone else, and nobody else", () => {
    expect(run("ADM aal2", "memberships", "insert")).toBe("allowed");
    for (const who of ["ADM aal1", "DIR aal2", "DPO aal2", "TL_A aal2", "APL", "ANON"]) expect(run(who, "memberships", "insert"), who).toBe("denied");
  });
  it("shows the grant list to the administrator at aal2 only, never the other college's", () => {
    expect(run("ADM aal2", "membership_grants", "select")).toBe("G_APPLIED_DIR,G_INVITE_CNS");
    for (const who of ["ADM aal1", "DIR aal2", "DPO aal2", "LDR aal2", "CNS_A aal2", "APL", "GRD", "ANON", "STAFF_X aal2"]) expect(run(who, "membership_grants", "select"), who).toBe("");
    expect(run("ADM aal2", "membership_grants", "insert")).toBe("allowed");
    expect(run("ADM aal2", "membership_grants", "update")).toBe("rows:2");
    for (const who of principals().map((p) => p.label)) expect(run(who, "membership_grants", "delete"), who).toBe("rows:0");
  });
  it("shows nobody an OTP counter or lockout", () => {
    for (const p of principals()) {
      for (const t of ["otp_requests", "otp_lockouts"]) {
        expect(run(p.label, t, "select"), `${p.label} ${t}`).toBe("");
        expect(run(p.label, t, "insert"), `${p.label} ${t}`).toBe("denied");
        expect(run(p.label, t, "update"), `${p.label} ${t}`).toBe("rows:0");
        expect(run(p.label, t, "delete"), `${p.label} ${t}`).toBe("rows:0");
      }
    }
  });
});

describe("the audit log (blueprint 4.3 audit.view, 4.5 item 10)", () => {
  it("is readable by the director, the administrator and the DPO at aal2, and by no one else", () => {
    for (const who of ["DIR aal2", "ADM aal2", "DPO aal2"]) expect(run(who, "audit_log", "select")).toBe("some");
    for (const who of ["DIR aal1", "ADM aal1", "DPO aal1", "LDR aal2", "TL_A aal2", "CNS_A aal2", "TC aal2", "APL", "GRD", "ANON", "STAFF_X aal2"]) expect(run(who, "audit_log", "select")).toBe("none");
  });

  it("is insert-only for the database and for no role: nobody writes, changes or deletes a row", () => {
    for (const p of principals()) {
      expect(run(p.label, "audit_log", "insert"), `${p.label} insert`).toBe("denied");
      expect(run(p.label, "audit_log", "update"), `${p.label} update`).toBe("rows:0");
      expect(run(p.label, "audit_log", "delete"), `${p.label} delete`).toBe("rows:0");
    }
  });
});

// Written by hand from the blueprint and the R1-M3 review, not computed: moving a lead across owner, team and stage.
describe("the oracle reads the write rules on leads", () => {
  const move = (label: string, name: string) => {
    const p = principals().find((x) => x.label === label);
    const m = MOVES.find((x) => x.name === name);
    if (!p || !m) throw new Error(`no ${label} or ${name}`);
    return moveExpectation(model, p, m);
  };
  it("lets a tele-caller move a queue lead to another stage (queue grants ignore the stage of the new row)", () => {
    expect(move("TC aal2", "move_stage")).toBe("rows:3"); // L1, L5 and L6: stage new, programme P1
    expect(move("CNS_A aal2", "move_stage")).toBe("rows:2"); // their own leads
    expect(move("TL_A aal2", "move_stage")).toBe("rows:4");
  });
  it("stops a counsellor moving a lead to another team, and a creator giving a lead to someone else", () => {
    expect(move("CNS_A aal2", "move_team")).toBe("denied");
    expect(move("CNS_A aal2", "create_for_other")).toBe("denied"); // owner CNS_B
    expect(move("CNS_B aal2", "create_for_other_team_a")).toBe("denied"); // owner CNS_A
    expect(move("CNS_A aal2", "create_for_other_team_a")).toBe("allowed"); // owner CNS_A is themselves
    expect(move("CNS_A aal2", "create_own_team_a")).toBe("allowed");
  });
  it("lets a team leader hand leads inside the team and nowhere else", () => {
    expect(move("TL_A aal2", "move_owner")).toBe("rows:4"); // the four team A leads they may edit
    expect(move("TL_A aal2", "move_team")).toBe("denied");
    expect(move("TL_A aal2", "create_for_other_team_a")).toBe("allowed");
    expect(move("TL_A aal2", "create_in_team_b")).toBe("denied");
  });
  it("lets the director and the administrator do all of it", () => {
    for (const who of ["DIR aal2", "ADM aal2"]) for (const m of MOVES) expect(move(who, m.name), `${who} ${m.name}`).not.toBe("denied");
  });
  it("lets nobody without a second factor, an applicant or an outsider write", () => {
    for (const who of ["APL", "GRD", "NOBODY", "ANON", "STAFF_X aal2", "LDR aal2", "DPO aal2"]) {
      for (const m of MOVES.filter((x) => x.kind === "insert")) expect(move(who, m.name), `${who} ${m.name}`).toBe("denied");
    }
  });
});

describe("the matrix covers the whole model", () => {
  it("has a statement template for every table in rbac.yaml", () => {
    for (const t of model.tables) expect(TEMPLATES[t.name], t.name).toBeDefined();
  });

  it("asserts every principal on every table and operation, and says how many", () => {
    const m = generateMatrix(model);
    expect(m.assertions).toBeGreaterThan(1000);
    expect(m.sql).toContain(`select plan(${m.assertions});`);
    expect(m.sql).toContain("rls_matrix_r1:");
    const asserts = m.sql.split("\n").filter((l) => l.startsWith("select is(pg_temp.matrix_"));
    expect(asserts.length).toBe(m.assertions - 3);
  });
});
