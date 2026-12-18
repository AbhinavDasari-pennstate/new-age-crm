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
  it("has the nine R1 roles and every permission of blueprint 4.3", () => {
    expect(model.roles.map((r) => r.code)).toEqual(["DIR", "LDR", "ADM", "DPO", "TL", "CNS", "TC", "APL", "GRD"]);
    expect(model.permissions).toHaveLength(56);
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

  it("matches every R1 cell of the matrix in plan/blueprint.md section 4.3", () => {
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
        const want = cell === "." ? undefined : `${have?.scope}${have?.qualifier ?? ""}`;
        expect(want, `${perm?.code} ${roleCode}`).toBe(cell === "." ? undefined : cell);
      });
      rows++;
    }
    expect(rows).toBe(56);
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
    expect(model.tables).toHaveLength(17);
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
    });
    expect(parseRule("any", "x")).toEqual({ terms: [{ type: "any" }], mfa: false });
    expect(parseRule("via:leads.lead_id", "x").terms).toEqual([{ type: "via", table: "leads", column: "lead_id" }]);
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
  it("rejects a missing operation", () => {
    bad(mutate("    delete: none\n", ""), /leads: missing delete rule/);
  });
  it("rejects a nav item whose permission the role does not hold", () => {
    bad(mutate("permissions:\n  - code: lead.read", "permissions:\n  - code: lead.other\n    grants: {}\n  - code: lead.read").replace("permission: lead.read", "permission: lead.other"), /nav DIR: item leads needs lead\.other/);
  });
  it("rejects a changed scope set", () => {
    bad(mutate("  Agg: aggregate\n", ""), /scopes must be exactly/);
  });
  it("rejects a via rule that points at an unknown table", () => {
    bad(mutate("select: perm:lead.read", "select: via:nowhere.id"), /leads\.select: via table nowhere is not in tables/);
  });
});
