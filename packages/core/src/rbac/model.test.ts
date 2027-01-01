import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadModel, parseRule, type Model } from "./model";

const root = new URL("../../../../", import.meta.url);
const yamlText = readFileSync(new URL("rbac.yaml", root), "utf8");
const blueprint = readFileSync(new URL("plan/blueprint.md", root), "utf8");

const model = loadModel(yamlText);

// A small valid document to mutate in the negative tests.
const base = `
version: 1
release: R1
scopes:
  A: all
  T: team
  O: own
  S: assigned
  G: programmes
  Q: queue
  R: referred
  L: linked
  Y: allowed
  Agg: aggregate
roles:
  - code: DIR
    name: Director
    kind: staff
  - code: APL
    name: Applicant
    kind: account_holder
    holder_kind: self
permissions:
  - code: lead.read
    grants:
      DIR: A
      APL: L
tables:
  leads:
    class: P2
    scope: lead
    select: perm:lead.read
    insert: none
    update: none
    delete: none
nav_items:
  - id: leads
    label: Leads
    permission: lead.read
nav:
  DIR:
    home: leads
    items: [leads]
    mobile: [leads]
`;

const mutate = (from: string, to: string) => {
  expect(base).toContain(from);
  return base.replace(from, to);
};

describe("loadModel on rbac.yaml", () => {
  it("has the R1, R2 and R3 roles and every permission of blueprint 4.3", () => {
    expect(model.roles.map((r) => r.code)).toEqual(["DIR", "LDR", "ADM", "DPO", "MKM", "MKE", "TL", "CNS", "TC", "SCR", "MOF", "ACC", "APL", "GRD"]);
    // The 56 of blueprint 4.3, the two of the identity check at turning 18 (R1-M7): record it, approve it, template.publish (R3-M3) and the two of office payments (R2-M6).
    expect(model.permissions).toHaveLength(61);
  });

  it("marks the director as the one role whose grant needs a second approver", () => {
    expect(model.roles.filter((r) => r.secondApproval).map((r) => r.code)).toEqual(["DIR"]);
  });

  it("stops anyone granting or changing their own membership", () => {
    const m = model.tables.find((t) => t.name === "memberships");
    expect(m?.ops.insert.notSelf).toEqual(["staff_user_id"]);
    expect(m?.ops.update.notSelf).toEqual(["staff_user_id"]);
    expect(m?.ops.select.notSelf).toEqual([]);
  });

  it("reads owns_profile, and refuses it on a table that has no lead to own (R2-M2)", () => {
    expect(parseRule("owns_profile", "x").terms).toEqual([{ type: "owns_profile" }]);
    expect(() => loadModel(mutate("insert: none", "insert: owns_profile").replace("    scope: lead\n", "").replace("select: perm:lead.read", "select: none"))).toThrow(/leads\.insert: owns_profile needs a table scope/);
    expect(loadModel(mutate("insert: none", "insert: owns_profile")).tables[0]?.ops.insert.terms).toEqual([{ type: "owns_profile" }]);
  });

  it("keeps the OTP counters and lockouts away from every caller", () => {
    for (const name of ["otp_requests", "otp_lockouts"]) {
      const t = model.tables.find((x) => x.name === name);
      for (const op of ["select", "insert", "update", "delete"] as const) expect(t?.ops[op].terms, `${name}.${op}`).toEqual([{ type: "none" }]);
    }
  });

  it("holds the grants the blueprint gives", () => {
    const grant = (perm: string, role: string) => model.permissions.find((p) => p.code === perm)?.grants[role];
    expect(grant("lead.read", "TL")).toEqual({ scope: "T", qualifier: null, limited: false });
    expect(grant("lead.read", "LDR")).toEqual({ scope: "Agg", qualifier: null, limited: false });
    expect(grant("lead.read", "CNS")?.scope).toBe("O");
    expect(grant("pii.contact.full", "TC")).toEqual({ scope: "Q", qualifier: "°", limited: true });
    expect(grant("pii.sensitive.view", "CNS")).toEqual({ scope: "O", qualifier: "*", limited: true });
    expect(grant("lead.create", "LDR")).toBeUndefined();
  });

  it("matches every R1, R2 and R3 cell of the matrix in plan/blueprint.md section 4.3, and grants nothing a cell leaves empty", () => {
    const lines = blueprint.split("\n");
    const start = lines.findIndex((l) => l.startsWith("| Permission | DIR |"));
    expect(start).toBeGreaterThan(0);
    const header = (lines[start] as string).split("|").map((s) => s.trim()).filter(Boolean).slice(1);
    const codeOf = (name: string) =>
      name.startsWith("lead.export (with PII)") ? "lead.export_pii" : name.startsWith("lead.export (masked)") ? "lead.export_masked" : (/^([a-z_.]+)/.exec(name)?.[1] as string);
    let rows = 0;
    for (let i = start + 2; (lines[i] as string).startsWith("|"); i++) {
      const cells = (lines[i] as string).split("|").map((s) => s.trim());
      cells.shift();
      cells.pop();
      const perm = model.permissions.find((p) => p.code === codeOf(cells[0] as string));
      expect(perm, `permission ${cells[0]}`).toBeDefined();
      header.forEach((roleCode, idx) => {
        if (!model.roles.some((r) => r.code === roleCode)) return;
        const cell = cells[idx + 1] as string;
        const have = perm?.grants[roleCode];
        expect(have ? `${have.scope}${have.qualifier ?? ""}` : ".", `${perm?.code} ${roleCode}`).toBe(cell);
      });
      rows++;
    }
    expect(rows).toBe(56);
  });

  // R3-M3: publishing a template is not a row of the blueprint's table. The administrator and the marketing manager hold it.
  it("gives template.publish to the administrator and the marketing manager only", () => {
    const grants = model.permissions.find((p) => p.code === "template.publish")?.grants ?? {};
    expect(Object.keys(grants).sort()).toEqual(["ADM", "MKM"]);
  });

  it("gives every table a rule for every operation and names only known permissions", () => {
    for (const t of model.tables) {
      for (const op of ["select", "insert", "update", "delete"] as const) {
        expect(t.ops[op], `${t.name}.${op}`).toBeDefined();
        for (const term of t.ops[op].terms) {
          if (term.type === "perm" || term.type === "perm_wide") {
            expect(model.permissions.some((p) => p.code === term.code), `${t.name}.${op} ${term.code}`).toBe(true);
          }
        }
      }
    }
    // The 28 tables of the base, plus the parent starts and the three tables of the turning-18 handover (R1-M7), the four of My Day, imports and push (R1-M9), the four of messaging (R1-M10) and the three of privacy (R1-M12). R2-M1 adds nineteen, R2-M3 the abandoned drafts, R2-M4 the files to delete, R2-M5 what the applicant is asked for and R2-M8 the merit rules, score imports and entrance scores. R2-M6 adds the payment checks and gaps. R3-M4 adds campaigns.
    expect(model.tables).toHaveLength(76);
  });

  it("lists only nav items whose permission the role holds", () => {
    for (const [role, nav] of Object.entries(model.nav)) {
      for (const id of nav.items) {
        const item = model.navItems.find((n) => n.id === id);
        expect(item, `${role} ${id}`).toBeDefined();
        if (item?.permission) {
          const perm = model.permissions.find((p) => p.code === item.permission);
          expect(perm?.grants[role], `${role} lacks ${item.permission} for ${id}`).toBeDefined();
        }
      }
    }
  });
});

describe("parseRule", () => {
  it("reads terms and the mfa suffix", () => {
    expect(parseRule("self:id or perm_wide:user.manage + mfa", "x")).toEqual({
      terms: [{ type: "self", column: "id" }, { type: "perm_wide", code: "user.manage" }],
      mfa: true,
      notSelf: [],
      staff: false,
    });
    expect(parseRule("any", "x")).toEqual({ terms: [{ type: "any" }], mfa: false, notSelf: [], staff: false });
    expect(parseRule("via:leads.lead_id", "x").terms).toEqual([{ type: "via", table: "leads", column: "lead_id" }]);
  });
  it("reads a not_self guard after the mfa suffix, in either order", () => {
    const want = { terms: [{ type: "perm_wide", code: "user.manage" }], mfa: true, notSelf: ["staff_user_id"], staff: false };
    expect(parseRule("perm_wide:user.manage + mfa + not_self:staff_user_id", "x")).toEqual(want);
    expect(parseRule("perm_wide:user.manage + not_self:staff_user_id + mfa", "x")).toEqual(want);
    expect(parseRule("perm_wide:user.manage + not_self:staff_user_id", "x")).toEqual({ ...want, mfa: false });
  });
  it("reads a team term and a staff suffix", () => {
    expect(parseRule("self:owner_id or team:team_id", "x").terms).toEqual([{ type: "self", column: "owner_id" }, { type: "team", column: "team_id" }]);
    expect(parseRule("self:owner_id + staff", "x")).toEqual({ terms: [{ type: "self", column: "owner_id" }], mfa: false, notSelf: [], staff: true });
    expect(() => parseRule("any + staff + staff", "t.insert")).toThrow(/t\.insert: repeated rule suffix staff/);
  });
  it("rejects a guard it does not know, a guard with no column and a repeated suffix", () => {
    expect(() => parseRule("any + whenever", "t.insert")).toThrow(/t\.insert: unknown rule suffix whenever/);
    expect(() => parseRule("any + not_self:", "t.insert")).toThrow(/t\.insert: unknown rule suffix not_self:/);
    expect(() => parseRule("any + mfa + mfa", "t.insert")).toThrow(/t\.insert: repeated rule suffix mfa/);
  });
  it("rejects an unknown term", () => {
    expect(() => parseRule("everyone", "t.select")).toThrow(/t\.select: unknown rule term everyone/);
  });
});

describe("loadModel validation", () => {
  const bad = (text: string, message: RegExp) => expect(() => loadModel(text)).toThrow(message);

  it("accepts the base document", () => {
    expect((loadModel(base) as Model).permissions).toHaveLength(1);
  });
  it("rejects a grant to a role that does not exist", () => {
    bad(mutate("      APL: L", "      APL: L\n      NOPE: A"), /lead\.read: grant for unknown role NOPE/);
  });
  it("rejects a malformed grant cell", () => {
    bad(mutate("      DIR: A", "      DIR: Z"), /lead\.read DIR: bad grant Z/);
  });
  it("rejects a row scope on the wrong kind of role", () => {
    bad(mutate("      APL: L", "      APL: T"), /lead\.read APL: scope T is not allowed for an account holder role/);
    bad(mutate("      DIR: A", "      DIR: L"), /lead\.read DIR: scope L is not allowed for a staff role/);
  });
  it("rejects a duplicate permission", () => {
    bad(mutate("permissions:", "permissions:\n  - code: lead.read\n    grants: {}"), /duplicate permission lead\.read/);
  });
  it("rejects a table rule that names an unknown permission", () => {
    bad(mutate("select: perm:lead.read", "select: perm:lead.nope"), /leads\.select: unknown permission lead\.nope/);
  });
  it("rejects a perm rule on a table without a scope builder", () => {
    bad(mutate("    scope: lead\n", ""), /leads\.select: perm: needs a table scope/);
  });
  it("reads the rows that ask for one more permission, and checks the permission and the scope", () => {
    const sensitive = "    scope: lead\n    sensitive:\n      column: kind\n      values: [certificate]\n      permission: lead.read\n";
    expect((loadModel(mutate("    scope: lead\n", sensitive)) as Model).tables[0]?.sensitive).toEqual({ column: "kind", values: ["certificate"], permission: "lead.read" });
    expect(loadModel(base).tables[0]?.sensitive).toBeNull();
    bad(mutate("    scope: lead\n", sensitive.replace("lead.read", "lead.nope")), /leads\.sensitive: unknown permission lead\.nope/);
    bad(mutate("    scope: lead\n", sensitive.replace("    scope: lead\n", "")), /leads\.sensitive: needs a table scope/);
  });
  it("accepts the scopes of rows that belong to an application or an applicant, and no other", () => {
    for (const scope of ["application", "application_child", "applicant"]) expect(loadModel(mutate("scope: lead\n", `scope: ${scope}\n`)).tables[0]?.scope).toBe(scope);
    bad(mutate("scope: lead\n", "scope: offer\n"), /leads: scope must be lead, lead_child, application, application_child or applicant/);
  });
  it("rejects a missing operation", () => {
    bad(mutate("    delete: none\n", ""), /leads: missing delete rule/);
  });
  it("rejects a nav item whose permission the role does not hold", () => {
    bad(mutate("permissions:\n  - code: lead.read", "permissions:\n  - code: lead.other\n    grants: {}\n  - code: lead.read").replace("permission: lead.read", "permission: lead.other"), /nav DIR: item leads needs lead\.other/);
  });
  it("rejects a changed scope set", () => {
    bad(mutate("  Agg: aggregate\n", ""), /scopes must be exactly/);
  });
  it("reads second_approval as a boolean on staff roles only", () => {
    expect(loadModel(mutate("    kind: staff\n", "    kind: staff\n    second_approval: true\n")).roles[0]?.secondApproval).toBe(true);
    expect(loadModel(base).roles[0]?.secondApproval).toBe(false);
    bad(mutate("    kind: staff\n", "    kind: staff\n    second_approval: yes\n"), /role DIR: second_approval must be true or false/);
    bad(mutate("    holder_kind: self\n", "    holder_kind: self\n    second_approval: true\n"), /role APL: second_approval is for staff roles only/);
  });
  it("rejects a via rule that points at an unknown table", () => {
    bad(mutate("select: perm:lead.read", "select: via:nowhere.id"), /leads\.select: via table nowhere is not in tables/);
  });
});
