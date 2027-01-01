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
  // Memberships of tenant one: fifteen with the scrutiny, merit, accounts and marketing officers (one more belongs to the other college). Hand counted.
  it("lets the administrator change every membership except their own", () => {
    expect(run("ADM aal2", "memberships", "select").split(",")).toHaveLength(15);
    expect(run("ADM aal2", "memberships", "update")).toBe("rows:14");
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

// R2-M1, written by hand from blueprint 4.3 and 4.4. The applications in the fixture: A1 (lead L1: owner CNS_A, team A, programme P1,
// under scrutiny), A3 (L3: CNS_B, team B, P2, under scrutiny) and A4 (L4: CNS_A, team A, a child, P1 and P2, submitted). The scrutiny
// officer works the status "under scrutiny" in P1; the merit and offers officer holds P2; the accounts officer has a queue like the scrutiny officer's.
describe("the oracle reads the R2 rows of the blueprint", () => {
  const sees = (tableName: string, want: Record<string, string>) => {
    for (const [who, rows] of Object.entries(want)) expect(run(who, tableName, "select"), `${who} ${tableName}`).toBe(rows);
  };

  it("shows applications to the queue, the programme, the team, the owner and the applicant", () => {
    for (const t of ["applications", "application_status_history"]) {
      const [a1, a3, a4] = t === "applications" ? ["A1", "A3", "A4"] : ["H1", "H3", "H4"];
      sees(t, {
        "DIR aal2": `${a1},${a3},${a4}`, "TL_A aal2": `${a1},${a4}`, "TL_B aal2": `${a3}`, "CNS_A aal2": `${a1},${a4}`, "CNS_B aal2": `${a3}`,
        "SCR aal2": `${a1}`, "MOF aal2": `${a3},${a4}`, "ACC aal2": "", "TC aal2": "", "ADM aal2": "", "LDR aal2": "",
        APL: `${a1}`, GRD: `${a4}`, PAR_ADULT: "", NOBODY: "", ANON: "", "STAFF_X aal2": "", "SCR aal1": "", "MOF aal1": "",
      });
    }
  });

  it("shows the applicant and the marks to whoever works one of their applications", () => {
    // L6 is interested in P2, the merit and offers officer's programme, but has not applied: no row for them.
    sees("applicants", { "DIR aal2": "L1,L2,L3,L4,L6", "TL_A aal2": "L1,L2,L4,L6", "CNS_A aal2": "L1,L4", "SCR aal2": "L1", "MOF aal2": "L3,L4", "ACC aal2": "", APL: "L1", GRD: "L4", PAR_ADULT: "" });
    sees("academic_records", { "DIR aal2": "AR1,AR2,AR3,AR4", "SCR aal2": "AR1", "MOF aal2": "AR3,AR4", "ACC aal2": "", "CNS_A aal2": "AR1,AR4", PAR_ADULT: "" });
  });

  it("never shows a counsellor, a team leader or the accounts officer a category (acceptance: category masking)", () => {
    sees("applicant_sensitive", { "DIR aal2": "L1,L2,L3,L4,L6", "SCR aal2": "L1", "MOF aal2": "L3,L4", APL: "L1", GRD: "L4", "SCR aal1": "" });
    for (const who of ["CNS_A aal2", "CNS_B aal2", "TL_A aal2", "TC aal2", "ACC aal2", "ADM aal2", "DPO aal2", "LDR aal2", "PAR_ADULT"]) {
      for (const t of ["applicant_sensitive", "offers", "merit_list_entries", "waitlist_entries", "seat_allocations"]) expect(run(who, t, "select"), `${who} ${t}`).toBe("");
      expect(run(who, "documents", "select"), who).not.toMatch(/D1C|D1O|D4I/);
    }
  });

  it("asks for the sensitive permission on category, income and disability certificates, passports and OCI cards", () => {
    sees("documents", { "DIR aal2": "D1,D1C,D1O,D3,D4I", "CNS_A aal2": "D1", "TL_A aal2": "D1", "SCR aal2": "D1,D1C,D1O", "MOF aal2": "D3,D4I", "ACC aal2": "", APL: "D1,D1C,D1O", GRD: "D4I", PAR_ADULT: "" });
  });

  it("gives guardian rows to whoever may see full contact details", () => {
    sees("guardians", { "DIR aal2": "G1,G2,G3,G4", "CNS_A aal2": "G1,G4", "SCR aal2": "G1", "MOF aal2": "G3,G4", "ACC aal2": "", "TC aal2": "", APL: "G1", GRD: "G4", PAR_ADULT: "" });
  });

  it("gives offers, ranks and seats to the officers who issue them, and offers to whoever pays them", () => {
    sees("offers", { "DIR aal2": "O1,O3,O4", "MOF aal2": "O3,O4", "SCR aal2": "", APL: "O1", GRD: "O4" });
    sees("merit_list_entries", { "DIR aal2": "E1,E3", "MOF aal2": "E3", "SCR aal2": "", APL: "" });
    sees("waitlist_entries", { "DIR aal2": "W1,W3", "MOF aal2": "W3", "ADM aal2": "" });
    sees("seat_allocations", { "DIR aal2": "SA3,SA4", "MOF aal2": "SA3,SA4", "ADM aal2": "", APL: "", GRD: "" });
  });

  it("gives payments and refunds to accounts, and never to the scrutiny officer", () => {
    sees("payments", { "DIR aal2": "P1,P3,P4", "ACC aal2": "P1,P3,P4", "MOF aal2": "P3,P4", "CNS_A aal2": "P1,P4", "TL_B aal2": "P3", APL: "P1", GRD: "P4", "SCR aal2": "", PAR_ADULT: "" });
    sees("refunds", { "DIR aal2": "R1,R3", "ACC aal2": "R1,R3", "MOF aal2": "R3", "SCR aal2": "", APL: "R1" });
  });

  it("gives the seat matrix and merit lists to staff, fees to everyone, and the handover file to those who may export", () => {
    sees("seat_matrix", { "CNS_A aal1": "SM1,SM2", "ACC aal2": "SM1,SM2", APL: "", ANON: "" });
    sees("merit_lists", { "SCR aal2": "ML1,ML2", APL: "" });
    sees("fee_schedules", { "CNS_A aal2": "F1", APL: "F1" });
    sees("erp_handovers", { "DIR aal2": "EH1", "MOF aal2": "EH1", "DPO aal2": "EH1", "ADM aal2": "", "ACC aal2": "", "SCR aal2": "", "MOF aal1": "" });
  });

  it("lets only the profile's owner write the applicant and application rows (R2-M2)", () => {
    // APL owns L1 and GRD owns L4. PAR_ADULT is a parent linked by an adult. The applicant and sensitive templates insert L5, which nobody owns.
    for (const name of ["guardians", "academic_records", "applications", "application_status_history"]) {
      for (const p of principals()) expect(run(p.label, name, "insert"), `${p.label} insert ${name}`).toBe(p.label === "APL" ? "allowed" : "denied");
    }
    for (const name of ["applicants", "applicant_sensitive"]) for (const p of principals()) expect(run(p.label, name, "insert"), `${p.label} insert ${name}`).toBe("denied");
    for (const name of ["applicants", "applicant_sensitive", "guardians", "academic_records", "applications"]) {
      for (const p of principals()) expect(run(p.label, name, "update"), `${p.label} update ${name}`).toBe(p.label === "APL" || p.label === "GRD" ? "rows:1" : "rows:0");
    }
    for (const p of principals()) expect(run(p.label, "application_status_history", "update"), `${p.label} update history`).toBe("rows:0");
    for (const name of ["applicants", "applicant_sensitive", "guardians", "academic_records", "applications", "application_status_history"]) {
      for (const p of principals()) expect(run(p.label, name, "delete"), `${p.label} delete ${name}`).toBe("rows:0");
    }
  });

  it("lets no role write the other R2 tables yet: each later milestone adds its own write rule", () => {
    const names = ["documents", "offers", "fee_schedules", "fee_items", "payments", "refunds", "refund_policies", "seat_matrix", "merit_lists", "merit_list_entries", "seat_allocations", "waitlist_entries", "erp_handovers"];
    for (const name of names) {
      for (const p of principals()) {
        // documents has its write rule since R2-M4 (the next test).
        if (name !== "documents") {
          expect(run(p.label, name, "insert"), `${p.label} insert ${name}`).toBe("denied");
          expect(run(p.label, name, "update"), `${p.label} update ${name}`).toBe("rows:0");
        }
        expect(run(p.label, name, "delete"), `${p.label} delete ${name}`).toBe("rows:0");
      }
    }
  });

  it("lets only the account that owns the profile add or change a document (R2-M4)", () => {
    // The insert goes on A1, the application of the adult applicant's own profile. PAR_ADULT is linked to it and does not own it.
    for (const p of principals()) {
      expect(run(p.label, "documents", "insert"), p.label).toBe(p.label === "APL" ? "allowed" : "denied");
      expect(run(p.label, "documents", "update"), p.label).toBe(p.label === "APL" ? "rows:3" : p.label === "GRD" ? "rows:1" : "rows:0");
    }
  });

  // Blueprint 4.2: G is over applications for the programmes on the membership, so it never matches a lead, applied or not.
  it("gives a programme grant no R1 lead row, and a queue without a lead stage none either", () => {
    for (const t of ["leads", "lead_contact", "lead_sensitive", "consents", "tasks", "interactions"]) sees(t, { "MOF aal2": "", "SCR aal2": "", "ACC aal2": "" });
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
    expect(m.sql).toContain("rls_matrix_r3:");
    const asserts = m.sql.split("\n").filter((l) => l.startsWith("select is(pg_temp.matrix_"));
    expect(asserts.length).toBe(m.assertions - 3);
  });

  it("asks a staff member without a second factor only about the operations that need one", () => {
    const sql = generateMatrix(model).sql;
    expect(sql).toContain("'SCR aal1: select applicants'");
    // Delete stays closed to everyone. Insert has a rule since R2-M2, so it is asked at aal1 too.
    expect(sql).not.toContain("'SCR aal1: delete applicants'");
    expect(sql).toContain("'SCR aal1: insert applicants'");
    expect(sql).toContain("'SCR aal2: insert applicants'");
  });
});
