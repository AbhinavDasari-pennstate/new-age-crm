import { parseYaml, type YamlValue } from "./yaml";

// The validated shape of rbac.yaml. Every generator reads this, never the raw yaml.

export const SCOPE_CODES = ["A", "T", "O", "S", "G", "Q", "R", "L", "Y", "Agg"] as const;
export type ScopeCode = (typeof SCOPE_CODES)[number];
export const OPS = ["select", "insert", "update", "delete"] as const;
export type Op = (typeof OPS)[number];

// secondApproval: granting this role needs a second person to approve it (not the requester, not the grantee).
export type Role = { code: string; name: string; kind: "staff" | "account_holder"; holderKind: "self" | "parent" | null; secondApproval: boolean };
// limited: the blueprint attaches a qualifier (*, a degree sign, a section sign, #) that RLS cannot express.
export type Grant = { scope: ScopeCode; qualifier: string | null; limited: boolean };
export type Permission = { code: string; note: string | null; grants: Record<string, Grant> };

export type Term =
  | { type: "none" }
  | { type: "any" }
  | { type: "identity" }
  | { type: "staff" }
  | { type: "owns_profile" }
  | { type: "self"; column: string }
  | { type: "team"; column: string }
  | { type: "via"; table: string; column: string }
  | { type: "perm"; code: string }
  | { type: "perm_wide"; code: string };
// notSelf: columns of the row that must not hold the caller's own user id (nobody changes their own grants).
// staff: the caller must be an active staff member of this college, whatever the terms say.
// owner: the caller's account must own the profile the row belongs to, whatever the terms say (set only when the rule asks).
export type Rule = { terms: Term[]; mfa: boolean; notSelf: string[]; staff: boolean; owner?: true };
// How a row becomes the row_scope app.can() reads: a lead row; a row of a lead; an application; a row of an application; a row that
// describes an applicant (the lead by owner, team or link, or any of their applications).
export const TABLE_SCOPES = ["lead", "lead_child", "application", "application_child", "applicant"] as const;
export type TableScope = (typeof TABLE_SCOPES)[number];
// Rows whose `column` holds one of `values` are read only by callers who also hold `permission` for the row.
export type Sensitive = { column: string; values: string[]; permission: string };
export type TableSpec = { name: string; cls: "P0" | "P1" | "P2" | "P3"; scope: TableScope | null; sensitive: Sensitive | null; ops: Record<Op, Rule> };
export type NavItem = { id: string; label: string; permission: string | null };
export type RoleNav = { home: string; items: string[]; mobile: string[] };
export type Model = {
  version: number;
  release: string;
  roles: Role[];
  permissions: Permission[];
  tables: TableSpec[];
  navItems: NavItem[];
  nav: Record<string, RoleNav>;
};

const STAFF_SCOPES: ScopeCode[] = ["A", "T", "O", "S", "G", "Q", "R", "Y", "Agg"];
const HOLDER_SCOPES: ScopeCode[] = ["L", "Y"];
const GRANT_CELL = /^(A|T|O|S|G|Q|R|L|Y|Agg)([*°†‡§¶#])?$/;
const CODE = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/;
const IDENT = /^[a-z][a-z_]*$/;

type Obj = { [key: string]: YamlValue };
const isObj = (v: YamlValue | undefined): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function obj(v: YamlValue | undefined, what: string): Obj {
  if (!isObj(v)) throw new Error(`rbac.yaml: ${what} must be a map`);
  return v;
}
function arr(v: YamlValue | undefined, what: string): YamlValue[] {
  if (!Array.isArray(v)) throw new Error(`rbac.yaml: ${what} must be a list`);
  return v;
}
function str(v: YamlValue | undefined, what: string): string {
  if (typeof v !== "string" || v === "") throw new Error(`rbac.yaml: ${what} must be a non-empty string`);
  return v;
}
function strings(v: YamlValue | undefined, what: string): string[] {
  return arr(v, what).map((x, i) => str(x, `${what}[${i}]`));
}

export function parseRule(text: string, label: string): Rule {
  // A rule is terms joined by `or`, then optional suffixes joined by `+`: `mfa`, `staff`, `owner` and `not_self:<column>`.
  const [body, ...suffixes] = text.trim().split(/\s+\+\s+/) as [string, ...string[]];
  let mfa = false;
  let staff = false;
  let owner = false;
  const notSelf: string[] = [];
  for (const raw of suffixes) {
    const suffix = raw.trim();
    let x: RegExpExecArray | null;
    if (suffix === "mfa") {
      if (mfa) throw new Error(`rbac.yaml: ${label}: repeated rule suffix mfa`);
      mfa = true;
    } else if (suffix === "staff") {
      if (staff) throw new Error(`rbac.yaml: ${label}: repeated rule suffix staff`);
      staff = true;
    } else if (suffix === "owner") {
      if (owner) throw new Error(`rbac.yaml: ${label}: repeated rule suffix owner`);
      owner = true;
    } else if ((x = /^not_self:([a-z_]+)$/.exec(suffix))) {
      const column = x[1] as string;
      if (notSelf.includes(column)) throw new Error(`rbac.yaml: ${label}: repeated rule suffix ${suffix}`);
      notSelf.push(column);
    } else {
      throw new Error(`rbac.yaml: ${label}: unknown rule suffix ${suffix}`);
    }
  }
  const terms = body.trim().split(/\s+or\s+/).map((raw): Term => {
    const t = raw.trim();
    if (t === "none" || t === "any" || t === "identity" || t === "staff" || t === "owns_profile") return { type: t };
    let x: RegExpExecArray | null;
    if ((x = /^self:([a-z_]+)$/.exec(t))) return { type: "self", column: x[1] as string };
    if ((x = /^team:([a-z_]+)$/.exec(t))) return { type: "team", column: x[1] as string };
    if ((x = /^via:([a-z_]+)\.([a-z_]+)$/.exec(t))) return { type: "via", table: x[1] as string, column: x[2] as string };
    if ((x = /^perm:([a-z_.]+)$/.exec(t))) return { type: "perm", code: x[1] as string };
    if ((x = /^perm_wide:([a-z_.]+)$/.exec(t))) return { type: "perm_wide", code: x[1] as string };
    throw new Error(`rbac.yaml: ${label}: unknown rule term ${t}`);
  });
  if (terms.some((t) => t.type === "none") && terms.length > 1) throw new Error(`rbac.yaml: ${label}: none cannot be combined with another term`);
  return { terms, mfa, notSelf, staff, ...(owner ? { owner } : {}) };
}

export function loadModel(text: string): Model {
  const doc = obj(parseYaml(text), "the document");
  if (doc.version !== 1) throw new Error("rbac.yaml: version must be 1");
  const release = str(doc.release, "release");

  const scopeKeys = Object.keys(obj(doc.scopes, "scopes"));
  if (scopeKeys.join(",") !== SCOPE_CODES.join(",")) throw new Error(`rbac.yaml: scopes must be exactly ${SCOPE_CODES.join(", ")}`);

  const roles: Role[] = arr(doc.roles, "roles").map((r, i) => {
    const o = obj(r, `roles[${i}]`);
    const kind = o.kind;
    if (kind !== "staff" && kind !== "account_holder") throw new Error(`rbac.yaml: role ${String(o.code)}: kind must be staff or account_holder`);
    let holderKind: Role["holderKind"] = null;
    if (kind === "account_holder") {
      if (o.holder_kind !== "self" && o.holder_kind !== "parent") throw new Error(`rbac.yaml: role ${String(o.code)}: holder_kind must be self or parent`);
      holderKind = o.holder_kind;
    }
    let secondApproval = false;
    if (o.second_approval !== undefined) {
      if (typeof o.second_approval !== "boolean") throw new Error(`rbac.yaml: role ${String(o.code)}: second_approval must be true or false`);
      if (kind !== "staff") throw new Error(`rbac.yaml: role ${String(o.code)}: second_approval is for staff roles only`);
      secondApproval = o.second_approval;
    }
    return { code: str(o.code, `roles[${i}].code`), name: str(o.name, `roles[${i}].name`), kind, holderKind, secondApproval };
  });
  const roleByCode = new Map<string, Role>();
  for (const r of roles) {
    if (!/^[A-Z]{2,4}$/.test(r.code)) throw new Error(`rbac.yaml: role code ${r.code} must be 2 to 4 capitals`);
    if (roleByCode.has(r.code)) throw new Error(`rbac.yaml: duplicate role ${r.code}`);
    roleByCode.set(r.code, r);
  }

  const permissions: Permission[] = [];
  const permByCode = new Map<string, Permission>();
  for (const [i, p] of arr(doc.permissions, "permissions").entries()) {
    const o = obj(p, `permissions[${i}]`);
    const code = str(o.code, `permissions[${i}].code`);
    if (!CODE.test(code)) throw new Error(`rbac.yaml: permission code ${code} must look like area.action`);
    if (permByCode.has(code)) throw new Error(`rbac.yaml: duplicate permission ${code}`);
    const grants: Record<string, Grant> = {};
    for (const [roleCode, cell] of Object.entries(obj(o.grants, `${code}.grants`))) {
      const role = roleByCode.get(roleCode);
      if (!role) throw new Error(`rbac.yaml: ${code}: grant for unknown role ${roleCode}`);
      const m = typeof cell === "string" ? GRANT_CELL.exec(cell) : null;
      if (!m) throw new Error(`rbac.yaml: ${code} ${roleCode}: bad grant ${String(cell)}`);
      const scope = m[1] as ScopeCode;
      if (role.kind === "staff" && !STAFF_SCOPES.includes(scope)) throw new Error(`rbac.yaml: ${code} ${roleCode}: scope ${scope} is not allowed for a staff role`);
      if (role.kind === "account_holder" && !HOLDER_SCOPES.includes(scope)) throw new Error(`rbac.yaml: ${code} ${roleCode}: scope ${scope} is not allowed for an account holder role`);
      const qualifier = m[2] ?? null;
      grants[roleCode] = { scope, qualifier, limited: qualifier !== null };
    }
    const perm: Permission = { code, note: typeof o.note === "string" ? o.note : null, grants };
    permissions.push(perm);
    permByCode.set(code, perm);
  }

  const tableObjs = obj(doc.tables, "tables");
  const tables: TableSpec[] = Object.entries(tableObjs).map(([name, raw]) => {
    if (!IDENT.test(name)) throw new Error(`rbac.yaml: table name ${name} is not a plain identifier`);
    const o = obj(raw, `tables.${name}`);
    const cls = o.class;
    if (cls !== "P0" && cls !== "P1" && cls !== "P2" && cls !== "P3") throw new Error(`rbac.yaml: ${name}: class must be P0 to P3`);
    const scope = (o.scope ?? null) as TableScope | null;
    if (scope !== null && !TABLE_SCOPES.includes(scope)) throw new Error(`rbac.yaml: ${name}: scope must be lead, lead_child, application, application_child or applicant`);
    let sensitive: Sensitive | null = null;
    if (o.sensitive !== undefined) {
      const x = obj(o.sensitive, `tables.${name}.sensitive`);
      sensitive = { column: str(x.column, `${name}.sensitive.column`), values: strings(x.values, `${name}.sensitive.values`), permission: str(x.permission, `${name}.sensitive.permission`) };
      if (!permByCode.has(sensitive.permission)) throw new Error(`rbac.yaml: ${name}.sensitive: unknown permission ${sensitive.permission}`);
      if (scope === null) throw new Error(`rbac.yaml: ${name}.sensitive: needs a table scope`);
    }
    const ops = {} as Record<Op, Rule>;
    for (const op of OPS) {
      const text = o[op];
      if (typeof text !== "string") throw new Error(`rbac.yaml: ${name}: missing ${op} rule`);
      const rule = parseRule(text, `${name}.${op}`);
      if (rule.owner && scope === null) throw new Error(`rbac.yaml: ${name}.${op}: owner needs a table scope`);
      for (const term of rule.terms) {
        if ((term.type === "perm" || term.type === "perm_wide") && !permByCode.has(term.code)) throw new Error(`rbac.yaml: ${name}.${op}: unknown permission ${term.code}`);
        if (term.type === "owns_profile" && scope === null) throw new Error(`rbac.yaml: ${name}.${op}: owns_profile needs a table scope`);
        if (term.type === "perm" && scope === null) throw new Error(`rbac.yaml: ${name}.${op}: perm: needs a table scope`);
        if (term.type === "via" && !(term.table in tableObjs)) throw new Error(`rbac.yaml: ${name}.${op}: via table ${term.table} is not in tables`);
      }
      ops[op] = rule;
    }
    return { name, cls, scope, sensitive, ops };
  });

  const navItems: NavItem[] = arr(doc.nav_items, "nav_items").map((n, i) => {
    const o = obj(n, `nav_items[${i}]`);
    const permission = o.permission === undefined ? null : str(o.permission, `nav_items[${i}].permission`);
    if (permission !== null && !permByCode.has(permission)) throw new Error(`rbac.yaml: nav item ${String(o.id)}: unknown permission ${permission}`);
    return { id: str(o.id, `nav_items[${i}].id`), label: str(o.label, `nav_items[${i}].label`), permission };
  });
  const itemById = new Map(navItems.map((n) => [n.id, n]));
  if (itemById.size !== navItems.length) throw new Error("rbac.yaml: duplicate nav item id");

  const nav: Record<string, RoleNav> = {};
  for (const [roleCode, raw] of Object.entries(obj(doc.nav, "nav"))) {
    if (!roleByCode.has(roleCode)) throw new Error(`rbac.yaml: nav for unknown role ${roleCode}`);
    const o = obj(raw, `nav.${roleCode}`);
    const entry: RoleNav = { home: str(o.home, `nav.${roleCode}.home`), items: strings(o.items, `nav.${roleCode}.items`), mobile: strings(o.mobile, `nav.${roleCode}.mobile`) };
    for (const id of entry.items) {
      const item = itemById.get(id);
      if (!item) throw new Error(`rbac.yaml: nav ${roleCode}: unknown item ${id}`);
      if (item.permission && !permByCode.get(item.permission)?.grants[roleCode]) throw new Error(`rbac.yaml: nav ${roleCode}: item ${id} needs ${item.permission}, which ${roleCode} does not hold`);
    }
    if (!entry.items.includes(entry.home)) throw new Error(`rbac.yaml: nav ${roleCode}: home ${entry.home} is not in items`);
    for (const id of entry.mobile) if (!entry.items.includes(id)) throw new Error(`rbac.yaml: nav ${roleCode}: mobile item ${id} is not in items`);
    if (entry.mobile.length > 5) throw new Error(`rbac.yaml: nav ${roleCode}: mobile nav has more than 5 items`);
    nav[roleCode] = entry;
  }

  return { version: 1, release, roles, permissions, tables, navItems, nav };
}
