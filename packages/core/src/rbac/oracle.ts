import { HOLDERS, ID, LINKS, MEMBERSHIPS, NBA_PARAMS_SQL, NBA_RULES_SQL, NOTICE_BODY_SQL, fixtureRows, raw, type HolderKey, type Membership, type Row, type StaffKey, type TenantKey, type Val } from "./fixture";
import type { Grant, Model, Op, Rule, TableSpec, Term } from "./model";

// The expected outcome of every (principal, table, operation), computed from rbac.yaml and the
// fixture. This is a second, independent reading of the access rules: the RLS policies in
// supabase/migrations are written by hand, and the matrix is red wherever the two disagree.

export type Principal = {
  label: string;
  sub: string | null; // auth user id; null is an anonymous request
  aal: "aal1" | "aal2" | null;
  kind: "staff" | "holder" | "none" | "anon";
  staff: StaffKey | null;
  holder: HolderKey | null;
};

const STAFF_ROLES: StaffKey[] = ["DIR", "LDR", "ADM", "DPO", "TL_A", "TL_B", "CNS_A", "CNS_B", "TC", "SCR", "MOF", "ACC", "MKM", "MKE"];

// Staff are tested at aal2 and aal1; the rest have no second factor.
export function principals(): Principal[] {
  const out: Principal[] = [];
  for (const k of STAFF_ROLES) {
    out.push({ label: `${k} aal2`, sub: ID.staff[k], aal: "aal2", kind: "staff", staff: k, holder: null });
    out.push({ label: `${k} aal1`, sub: ID.staff[k], aal: "aal1", kind: "staff", staff: k, holder: null });
  }
  // A staff member of the other college: signed in, but not of this tenant.
  out.push({ label: "STAFF_X aal2", sub: ID.staff.STAFF_X, aal: "aal2", kind: "none", staff: "STAFF_X", holder: null });
  for (const h of ["APL", "GRD", "PAR_ADULT"] as HolderKey[]) out.push({ label: h, sub: ID.holder[h], aal: null, kind: "holder", staff: null, holder: h });
  out.push({ label: "NOBODY", sub: ID.holder.NOBODY, aal: null, kind: "none", staff: null, holder: null });
  out.push({ label: "ANON", sub: null, aal: null, kind: "anon", staff: null, holder: null });
  return out;
}

// ---- who holds what -------------------------------------------------------------------------

function activeMemberships(p: Principal): Membership[] {
  if (p.kind !== "staff" || !p.staff) return [];
  return MEMBERSHIPS.filter((m) => m.staff === p.staff && m.tenant === "T1");
}

const grantFor = (model: Model, perm: string, role: string): Grant | undefined => model.permissions.find((x) => x.code === perm)?.grants[role];

// stageAny: a queue grant ignores the stage (the check on the new row of an update, so a lead may leave the queue).
type Scope = { lead_id: string; owner_id: string | null; team_id: string | null; stage: string; programme_ids: string[]; stageAny?: boolean; application?: boolean };

const overlaps = (a: string[], b: string[]) => a.some((x) => b.includes(x));

// app.can(perm, row_scope): scope A and Y match any row; the others compare the row to the membership.
export function can(model: Model, p: Principal, perm: string, scope: Scope | null): boolean {
  if (!scope) return false;
  for (const m of activeMemberships(p)) {
    const g = grantFor(model, perm, m.role);
    if (!g || g.limited) continue;
    if (g.scope === "A" || g.scope === "Y") return true;
    if (g.scope === "T" && m.teamId !== null && scope.team_id === m.teamId) return true;
    if (g.scope === "O" && scope.owner_id === p.sub) return true;
    if (g.scope === "Q" && (scope.stageAny || m.queueStages.includes(scope.stage)) && overlaps(scope.programme_ids, m.programmeIds)) return true;
    // Blueprint 4.2: a programme set is over applications, so a lead's own interests never match.
    if (g.scope === "G" && scope.application && overlaps(scope.programme_ids, m.programmeIds)) return true;
  }
  if (p.kind === "holder" && p.holder) {
    const h = HOLDERS.find((x) => x.key === p.holder);
    if (!h || h.tenant !== "T1") return false;
    const g = grantFor(model, perm, h.kind === "self" ? "APL" : "GRD");
    if (!g || g.limited) return false;
    if (g.scope === "Y") return true;
    if (g.scope === "L") return LINKS.some((l) => l.holder === p.holder && l.tenant === "T1" && l.canView && ID.lead[l.lead] === scope.lead_id);
  }
  return false;
}

// app.can_wide(perm): scope A or Y only.
export function canWide(model: Model, p: Principal, perm: string): boolean {
  for (const m of activeMemberships(p)) {
    const g = grantFor(model, perm, m.role);
    if (g && !g.limited && (g.scope === "A" || g.scope === "Y")) return true;
  }
  if (p.kind === "holder" && p.holder) {
    const h = HOLDERS.find((x) => x.key === p.holder);
    if (h && h.tenant === "T1") {
      const g = grantFor(model, perm, h.kind === "self" ? "APL" : "GRD");
      if (g && !g.limited && g.scope === "Y") return true;
    }
  }
  return false;
}

const isIdentity = (p: Principal) => p.kind === "staff" || p.kind === "holder";

// app.owns_profile: an account of this college whose link to a profile of this college is owner, consent giver and may view. The
// fixture gives consent_giver to the owner and restricts no profile, so supabase/tests/database/owns_profile.test.sql tells those
// apart.
function ownsProfile(p: Principal, leadId: string): boolean {
  if (p.kind !== "holder" || HOLDERS.find((h) => h.key === p.holder)?.tenant !== "T1") return false;
  return homeLead(leadId) !== undefined && LINKS.some((l) => l.holder === p.holder && l.tenant === "T1" && ID.lead[l.lead] === leadId && l.owner && l.canView);
}

// ---- rows and rules -------------------------------------------------------------------------

const leadRows = (): Row[] => fixtureRows().leads as Row[];

const uuids = (v: Val | undefined): string[] => [...String((v as { raw: string }).raw).matchAll(/'([0-9a-f-]{36})'/g)].map((m) => m[1] as string);
const homeLead = (id: Val | undefined): Row | undefined => leadRows().find((l) => l.id === String(id) && l.tenant === "T1");
const applicationRows = (): Row[] => fixtureRows().applications as Row[];

function leadScope(source: Row, leadId: string): Scope {
  return {
    lead_id: leadId,
    owner_id: (source.cols.owner_id as string | null) ?? null,
    team_id: (source.cols.team_id as string | null) ?? null,
    stage: String(source.cols.stage),
    programme_ids: uuids(source.cols.interested_programme_ids),
  };
}

// An application is read with its lead's owner, team and link, but with its own status and programmes.
function applicationScope(row: { cols: Record<string, Val> }): Scope | null {
  const lead = homeLead(row.cols.lead_id);
  return lead ? { ...leadScope(lead, lead.id), application: true, stage: String(row.cols.status), programme_ids: uuids(row.cols.programme_ids) } : null;
}

// The row_scope a row presents to app.can(). A lead row describes itself, so a lead about to be inserted carries its own scope.
// A row that belongs to a lead or an application takes that one's scope, and has none when it is missing or in another tenant.
// A row describing an applicant takes the lead without its stage and interests (applicantCan adds the applications).
export function rowScope(table: TableSpec, row: { cols: Record<string, Val> }): Scope | null {
  switch (table.scope) {
    case null:
      return null;
    case "lead":
      return leadScope(row as Row, String(row.cols.id));
    case "lead_child":
    case "applicant": {
      const lead = homeLead(row.cols.lead_id);
      if (!lead) return null;
      const scope = leadScope(lead, lead.id);
      return table.scope === "lead_child" ? scope : { ...scope, stage: "", programme_ids: [] };
    }
    case "application":
      return applicationScope(row);
    case "application_child": {
      const app = applicationRows().find((a) => a.id === String(row.cols.application_id) && a.tenant === "T1");
      return app ? applicationScope(app) : null;
    }
  }
}

// app.can over a row, and for an applicant row also over each of the person's applications.
function rowCan(model: Model, p: Principal, table: TableSpec, perm: string, row: { cols: Record<string, Val> }): boolean {
  if (can(model, p, perm, rowScope(table, row))) return true;
  if (table.scope !== "applicant") return false;
  return applicationRows().some((a) => a.tenant === "T1" && a.cols.lead_id === row.cols.lead_id && can(model, p, perm, applicationScope(a)));
}

function termPasses(model: Model, p: Principal, table: TableSpec, term: Term, row: { cols: Record<string, Val> }, selectLeadIds: () => Set<string>): boolean {
  switch (term.type) {
    case "none":
      return false;
    case "any":
      return true;
    case "identity":
      return isIdentity(p);
    case "staff":
      return p.kind === "staff";
    case "self":
      return p.sub !== null && row.cols[term.column] === p.sub;
    case "team":
      return activeMemberships(p).some((m) => m.teamId !== null && row.cols[term.column] === m.teamId);
    case "via":
      return selectLeadIds().has(String(row.cols[term.column]));
    case "owns_profile": {
      const scope = rowScope(table, row);
      return scope !== null && ownsProfile(p, scope.lead_id);
    }
    case "perm":
      return rowCan(model, p, table, term.code, row);
    case "perm_wide":
      return canWide(model, p, term.code);
  }
}

// Does `rule` let `p` through for `row`? The tenant filter comes first: a row of another tenant is never seen.
function rulePasses(model: Model, p: Principal, table: TableSpec, rule: Rule, row: { tenant: TenantKey | null; cols: Record<string, Val> }, selectLeadIds: () => Set<string>): boolean {
  if (row.tenant !== null && row.tenant !== "T1") return false;
  if (rule.mfa && p.kind === "staff" && p.aal !== "aal2") return false;
  if (rule.staff && p.kind !== "staff") return false;
  // A not_self guard: the row's column must not be the caller's own id (nobody changes their own grants).
  if (rule.notSelf.some((column) => p.sub !== null && row.cols[column] === p.sub)) return false;
  const restricted = table.sensitive;
  if (restricted && restricted.values.includes(String(row.cols[restricted.column])) && !rowCan(model, p, table, restricted.permission, row)) return false;
  return rule.terms.some((t) => termPasses(model, p, table, t, row, selectLeadIds));
}

function visibleLeadIds(model: Model, p: Principal): Set<string> {
  const leads = model.tables.find((t) => t.name === "leads") as TableSpec;
  const sel = leads.ops.select;
  return new Set(leadRows().filter((r) => rulePasses(model, p, leads, sel, r, () => new Set())).map((r) => r.id));
}

// ---- the statements the matrix runs ---------------------------------------------------------

export type Template = {
  // select: ids come back as labels; count: only the number of rows (seeded definition tables);
  // any: only whether at least one row is visible (a log that grows with every write)
  selectMode: "ids" | "count" | "any";
  selectSql: string;
  insertSql: string;
  insertRow: { tenant: TenantKey; cols: Record<string, Val> };
  updateSql: string;
  deleteSql: string;
  // the one row the delete statement targets, so its outcome is a single yes or no
  deleteRowId: string;
};

const T1 = "T1" as const;
// In an insert template, this column holds the id of whoever runs the statement.
const SELF = "$self";
const tid = (k: TenantKey) => (k === "T1" ? "11111111-1111-4111-8111-000000000001" : "11111111-1111-4111-8111-000000000002");
const idOfRoleLookup = (code: string) => `(select id from pg_temp.matrix_ids where name = 'role:${code}')`;
const idOfPermLookup = (code: string) => `(select id from pg_temp.matrix_ids where name = 'perm:${code}')`;

export const TEMPLATES: Record<string, Template> = {
  tenants: {
    selectMode: "ids", selectSql: "select id from app.tenants",
    insertSql: `insert into app.tenants (name) values ('Tmp College')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.tenants set updated_at = now()",
    deleteSql: `delete from app.tenants where id = '${tid("T1")}'`, deleteRowId: tid("T1"),
  },
  campuses: {
    selectMode: "ids", selectSql: "select id from app.campuses",
    insertSql: `insert into app.campuses (tenant_id, name) values ('${tid("T1")}', 'Tmp Campus')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.campuses set updated_at = now()",
    deleteSql: `delete from app.campuses where id = '${ID.campusDisposable}'`, deleteRowId: ID.campusDisposable,
  },
  sub_processors: {
    selectMode: "ids", selectSql: "select id from app.sub_processors",
    insertSql: `insert into app.sub_processors (tenant_id, sort_order, vendor, purpose, data_classes, processing_location, country, residency) values ('${tid("T1")}', 9, 'Tmp Provider', 'Tmp', array['phone_number'], 'India', 'India', 'india')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.sub_processors set updated_at = now()",
    deleteSql: `delete from app.sub_processors where id = '${ID.subProcDisposable}'`, deleteRowId: ID.subProcDisposable,
  },
  departments: {
    selectMode: "ids", selectSql: "select id from app.departments",
    insertSql: `insert into app.departments (tenant_id, name) values ('${tid("T1")}', 'Tmp Dept')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.departments set updated_at = now()",
    deleteSql: `delete from app.departments where id = '${ID.deptDisposable}'`, deleteRowId: ID.deptDisposable,
  },
  programmes: {
    selectMode: "ids", selectSql: "select id from app.programmes",
    insertSql: `insert into app.programmes (tenant_id, name, level) values ('${tid("T1")}', 'Tmp Programme', 'UG')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.programmes set updated_at = now()",
    deleteSql: `delete from app.programmes where id = '${ID.pDisposable}'`, deleteRowId: ID.pDisposable,
  },
  intakes: {
    selectMode: "ids", selectSql: "select id from app.intakes",
    insertSql: `insert into app.intakes (tenant_id, academic_year) values ('${tid("T1")}', '2098-99')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.intakes set updated_at = now()",
    deleteSql: `delete from app.intakes where id = '${ID.intakeDisposable}'`, deleteRowId: ID.intakeDisposable,
  },
  teams: {
    selectMode: "ids", selectSql: "select id from app.teams",
    insertSql: `insert into app.teams (tenant_id, name) values ('${tid("T1")}', 'Tmp Team')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.teams set updated_at = now()",
    deleteSql: `delete from app.teams where id = '${ID.teamDisposable}'`, deleteRowId: ID.teamDisposable,
  },
  roles: {
    selectMode: "count", selectSql: "select id from app.roles",
    insertSql: `insert into app.roles (code, name, kind) values ('TMP', 'Tmp Role', 'staff')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.roles set name = 'x'",
    deleteSql: `delete from app.roles where code = 'APL'`, deleteRowId: "",
  },
  file_deletions: {
    selectMode: "ids", selectSql: "select id from app.file_deletions",
    insertSql: `insert into app.file_deletions (tenant_id, s3_key) values ('${tid("T1")}', 'quarantine/tmp')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.file_deletions set updated_at = now()",
    deleteSql: `delete from app.file_deletions where id = '${ID.fileDeletion.fd1}'`, deleteRowId: ID.fileDeletion.fd1,
  },
  permissions: {
    selectMode: "count", selectSql: "select id from app.permissions",
    insertSql: `insert into app.permissions (code) values ('tmp.permission')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.permissions set note = 'x'",
    deleteSql: `delete from app.permissions where code = 'lead.read'`, deleteRowId: "",
  },
  role_permissions: {
    selectMode: "count", selectSql: "select role_id from app.role_permissions",
    insertSql: `insert into app.role_permissions (role_id, permission_id, scope, limited) values (${idOfRoleLookup("APL")}, ${idOfPermLookup("audit.view")}, 'A', false)`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.role_permissions set scope = 'A'",
    deleteSql: "delete from app.role_permissions where scope = 'A'", deleteRowId: "",
  },
  staff_users: {
    selectMode: "ids", selectSql: "select id from app.staff_users",
    insertSql: `insert into app.staff_users (id, tenant_id, name) values ('${ID.staff.SPARE_STAFF}', '${tid("T1")}', 'Tmp Staff')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.staff_users set updated_at = now()",
    deleteSql: `delete from app.staff_users where id = '${ID.staff.STAFF_BARE}'`, deleteRowId: ID.staff.STAFF_BARE,
  },
  memberships: {
    selectMode: "ids", selectSql: "select id from app.memberships",
    // A counsellor role for someone else: the director role also needs a second approver, which the hand-written
    // memberships.test.sql covers; this row is for the rule in rbac.yaml.
    insertSql: `insert into app.memberships (tenant_id, staff_user_id, role_id) values ('${tid("T1")}', '${ID.staff.TL_A}', ${idOfRoleLookup("CNS")})`, insertRow: { tenant: T1, cols: { staff_user_id: ID.staff.TL_A } },
    updateSql: "update app.memberships set updated_at = now()",
    deleteSql: `delete from app.memberships where id = '${MEMBERSHIPS.find((m) => m.staff === "STAFF_DISPOSABLE")?.id}'`, deleteRowId: MEMBERSHIPS.find((m) => m.staff === "STAFF_DISPOSABLE")?.id ?? "",
  },
  membership_grants: {
    selectMode: "ids", selectSql: "select id from app.membership_grants",
    insertSql: `insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, status) values ('${tid("T1")}', 'tmp@college.invalid', ${idOfRoleLookup("CNS")}, app.uid(), 'approved')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.membership_grants set updated_at = now()",
    deleteSql: `delete from app.membership_grants where id = '${ID.grant.inviteCns}'`, deleteRowId: ID.grant.inviteCns,
  },
  otp_requests: {
    selectMode: "ids", selectSql: "select id from app.otp_requests",
    insertSql: `insert into app.otp_requests (channel, identifier_hash, ip_hash) values ('sms', 'tmp-identifier', 'tmp-ip')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.otp_requests set consumed_at = now()",
    deleteSql: "delete from app.otp_requests where identifier_hash = 'tmp-identifier'", deleteRowId: "",
  },
  otp_lockouts: {
    selectMode: "ids", selectSql: "select id from app.otp_lockouts",
    insertSql: `insert into app.otp_lockouts (identifier_hash) values ('tmp-identifier')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.otp_lockouts set updated_at = now()",
    deleteSql: "delete from app.otp_lockouts where identifier_hash = 'tmp-identifier'", deleteRowId: "",
  },
  account_holders: {
    selectMode: "ids", selectSql: "select id from app.account_holders",
    insertSql: `insert into app.account_holders (id, tenant_id, kind) values ('${ID.holder.SPARE_HOLDER}', '${tid("T1")}', 'self')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.account_holders set updated_at = now()",
    deleteSql: `delete from app.account_holders where id = '${ID.holder.APL}'`, deleteRowId: ID.holder.APL,
  },
  account_profile_links: {
    selectMode: "ids", selectSql: "select id from app.account_profile_links",
    insertSql: `insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation) values ('${tid("T1")}', '${ID.holder.APL}', '${ID.lead.L2}', 'self')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.account_profile_links set updated_at = now()",
    deleteSql: `delete from app.account_profile_links where id = '${LINKS[0]?.id}'`, deleteRowId: LINKS[0]?.id ?? "",
  },
  parent_starts: {
    selectMode: "ids", selectSql: "select id from app.parent_starts",
    insertSql: `insert into app.parent_starts (tenant_id, link_ref) values ('${tid("T1")}', 'aaaaaaaaaaaaaaaa')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.parent_starts set updated_at = now()",
    deleteSql: `delete from app.parent_starts where id = '${ID.parentStart.ps1}'`, deleteRowId: ID.parentStart.ps1,
  },
  handover_cases: {
    selectMode: "ids", selectSql: "select id from app.handover_cases",
    insertSql: `insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on) values ('${tid("T1")}', '${ID.lead.L2}', '${ID.holder.GRD}', date '2027-01-01', date '2027-01-31')`,
    insertRow: { tenant: T1, cols: { lead_id: ID.lead.L2 } },
    updateSql: "update app.handover_cases set updated_at = now()",
    deleteSql: `delete from app.handover_cases where id = '${ID.caseL4}'`, deleteRowId: ID.caseL4,
  },
  handover_notices: {
    selectMode: "ids", selectSql: "select id from app.handover_notices",
    insertSql: `insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) values ('${tid("T1")}', '${ID.caseL4}', 'parent', 'first', date '2027-01-01')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.handover_notices set updated_at = now()",
    deleteSql: `delete from app.handover_notices where id = '${ID.noticeL4}'`, deleteRowId: ID.noticeL4,
  },
  consent_supersessions: {
    selectMode: "ids", selectSql: "select consent_id from app.consent_supersessions",
    insertSql: `insert into app.consent_supersessions (consent_id, tenant_id, lead_id) values ('${ID.consent.c1}', '${tid("T1")}', '${ID.lead.L1}')`,
    insertRow: { tenant: T1, cols: { lead_id: ID.lead.L1 } },
    updateSql: "update app.consent_supersessions set superseded_by = null",
    deleteSql: `delete from app.consent_supersessions where consent_id = '${ID.consent.c3}'`, deleteRowId: ID.consent.c3,
  },
  leads: {
    selectMode: "ids", selectSql: "select id from app.leads",
    insertSql: `insert into app.leads (tenant_id, enquiry_ref) values ('${tid("T1")}', 'NA-27-TMP001')`,
    insertRow: { tenant: T1, cols: { id: "tmp", owner_id: null, team_id: null, stage: "new", interested_programme_ids: raw("'{}'::uuid[]") } },
    updateSql: "update app.leads set updated_at = now()",
    deleteSql: `delete from app.leads where id = '${ID.lead.L6}'`, deleteRowId: ID.lead.L6,
  },
  lead_contact: {
    selectMode: "ids", selectSql: "select lead_id from app.lead_contact",
    insertSql: `insert into app.lead_contact (lead_id, tenant_id, phone_enc) values ('${ID.lead.L6}', '${tid("T1")}', decode('0102', 'hex'))`,
    insertRow: { tenant: T1, cols: { lead_id: ID.lead.L6 } },
    updateSql: "update app.lead_contact set updated_at = now()",
    deleteSql: `delete from app.lead_contact where lead_id = '${ID.lead.L1}'`, deleteRowId: ID.lead.L1,
  },
  stages: {
    selectMode: "ids", selectSql: "select id from app.stages",
    insertSql: `insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values ('${tid("T1")}', 'tmp', 'Tmp', 'Tmp', 99, 'open')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.stages set updated_at = now()",
    deleteSql: `delete from app.stages where id = '${ID.stage.disposable}'`, deleteRowId: ID.stage.disposable,
  },
  assignment_rules: {
    selectMode: "ids", selectSql: "select id from app.assignment_rules",
    insertSql: `insert into app.assignment_rules (tenant_id, name, team_id) values ('${tid("T1")}', 'Tmp rule', '${ID.teamA}')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.assignment_rules set updated_at = now()",
    deleteSql: `delete from app.assignment_rules where id = '${ID.rule.disposable}'`, deleteRowId: ID.rule.disposable,
  },
  interactions: {
    selectMode: "ids", selectSql: "select id from app.interactions",
    insertSql: `insert into app.interactions (tenant_id, lead_id, kind) values ('${tid("T1")}', '${ID.lead.L6}', 'note')`, insertRow: { tenant: T1, cols: { lead_id: ID.lead.L6 } },
    updateSql: "update app.interactions set detail = '{}'::jsonb",
    deleteSql: `delete from app.interactions where id = '${ID.interaction.L1}'`, deleteRowId: ID.interaction.L1,
  },
  tasks: {
    selectMode: "ids", selectSql: "select id from app.tasks",
    insertSql: `insert into app.tasks (tenant_id, lead_id, due_at) values ('${tid("T1")}', '${ID.lead.L6}', now())`, insertRow: { tenant: T1, cols: { lead_id: ID.lead.L6 } },
    updateSql: "update app.tasks set updated_at = now()",
    deleteSql: `delete from app.tasks where id = '${ID.task.L1}'`, deleteRowId: ID.task.L1,
  },
  saved_views: {
    selectMode: "ids", selectSql: "select id from app.saved_views",
    // owner_id is the caller (app.uid()): the oracle fills in the principal where the marker stands.
    insertSql: `insert into app.saved_views (tenant_id, owner_id, name) values ('${tid("T1")}', app.uid(), 'Tmp view')`, insertRow: { tenant: T1, cols: { owner_id: SELF } },
    updateSql: "update app.saved_views set updated_at = now()",
    deleteSql: `delete from app.saved_views where id = '${ID.view.cnsA}'`, deleteRowId: ID.view.cnsA,
  },
  import_runs: {
    selectMode: "ids", selectSql: "select id from app.import_runs",
    insertSql: `insert into app.import_runs (tenant_id, source) values ('${tid("T1")}', 'Tmp fair')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.import_runs set updated_at = now()",
    deleteSql: `delete from app.import_runs where id = '${ID.importRun.r1}'`, deleteRowId: ID.importRun.r1,
  },
  nba_rule_sets: {
    selectMode: "ids", selectSql: "select id from app.nba_rule_sets",
    // The home college's second version: the guard wants the next number, so the fixture's first one stays the newest until this runs.
    insertSql: `insert into app.nba_rule_sets (tenant_id, version, rules, params) values ('${tid("T1")}', 2, ${NBA_RULES_SQL}, ${NBA_PARAMS_SQL})`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.nba_rule_sets set note = 'x'",
    deleteSql: `delete from app.nba_rule_sets where id = '${ID.nbaSet.v1}'`, deleteRowId: ID.nbaSet.v1,
  },
  nba_dismissals: {
    selectMode: "ids", selectSql: "select id from app.nba_dismissals",
    insertSql: `insert into app.nba_dismissals (tenant_id, lead_id, staff_id, rule_code, rule_version, reason) values ('${tid("T1")}', '${ID.lead.L1}', app.uid(), 'quiet', 0, 'other')`,
    insertRow: { tenant: T1, cols: { staff_id: SELF } },
    updateSql: "update app.nba_dismissals set reason = 'other'",
    deleteSql: `delete from app.nba_dismissals where id = '${ID.dismissal.cnsA}'`, deleteRowId: ID.dismissal.cnsA,
  },
  push_subscriptions: {
    selectMode: "ids", selectSql: "select id from app.push_subscriptions",
    insertSql: `insert into app.push_subscriptions (tenant_id, staff_id, endpoint, p256dh, auth) values ('${tid("T1")}', app.uid(), 'https://push.example/tmp', 'AAAAAAAAAAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBBBBBBBBBB')`,
    insertRow: { tenant: T1, cols: { staff_id: SELF } },
    updateSql: "update app.push_subscriptions set updated_at = now()",
    deleteSql: `delete from app.push_subscriptions where id = '${ID.push.cnsA}'`, deleteRowId: ID.push.cnsA,
  },
  consent_notices: {
    selectMode: "ids", selectSql: "select id from app.consent_notices",
    insertSql: `insert into app.consent_notices (tenant_id, version, language, body) values ('${tid("T1")}', 9, 'en', ${NOTICE_BODY_SQL})`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.consent_notices set version = version",
    deleteSql: `delete from app.consent_notices where id = '${ID.notice.n1}'`, deleteRowId: ID.notice.n1,
  },
  consents: {
    selectMode: "ids", selectSql: "select id from app.consents",
    insertSql: `insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values ('${tid("T1")}', '${ID.lead.L1}', 'counselling_contact', now(), '${ID.notice.n1}', 'staff')`,
    insertRow: { tenant: T1, cols: { lead_id: ID.lead.L1 } },
    updateSql: "update app.consents set channel = 'staff'",
    deleteSql: `delete from app.consents where id = '${ID.consent.c1}'`, deleteRowId: ID.consent.c1,
  },
  privacy_requests: {
    selectMode: "ids", selectSql: "select id from app.privacy_requests",
    insertSql: `insert into app.privacy_requests (tenant_id, kind, lead_id, enquiry_ref, raised_by, verification_method, due_at) values ('${tid("T1")}', 'access', '${ID.lead.L1}', 'NA-27-RQ0009', 'dpo', 'enquiry_ref_otp', now() + interval '90 days')`,
    insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.privacy_requests set updated_at = now()",
    deleteSql: `delete from app.privacy_requests where id = '${ID.request.r1}'`, deleteRowId: ID.request.r1,
  },
  retention_policies: {
    selectMode: "ids", selectSql: "select id from app.retention_policies",
    insertSql: `insert into app.retention_policies (tenant_id, rule_key) values ('${tid("T1")}', 'admitted_record')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.retention_policies set updated_at = now()",
    deleteSql: `delete from app.retention_policies where id = '${ID.retention.rp2}'`, deleteRowId: ID.retention.rp2,
  },
  privacy_notices: {
    selectMode: "ids", selectSql: "select id from app.privacy_notices",
    insertSql: `insert into app.privacy_notices (tenant_id, lead_id, enquiry_ref, erase_on, queued_at) values ('${tid("T1")}', '${ID.lead.L2}', 'NA-27-RQ0010', current_date + 2, now())`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.privacy_notices set updated_at = now()",
    deleteSql: `delete from app.privacy_notices where id = '${ID.privNotice.pn1}'`, deleteRowId: ID.privNotice.pn1,
  },
  // R1-M13. The signed agreement is read by the administrator and the DPO; the incident, its notices and its list are the DPO's. No policy writes any of them.
  processing_agreements: {
    selectMode: "ids", selectSql: "select id from app.processing_agreements",
    insertSql: `insert into app.processing_agreements (tenant_id, version, signed_on, college_signatory, processor_signatory, file_key) values ('${tid("T1")}', 'v-oracle', current_date, 'A', 'B', 'filed/x')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.processing_agreements set updated_at = now()",
    deleteSql: `delete from app.processing_agreements where id = '${ID.agreement.a1}'`, deleteRowId: ID.agreement.a1,
  },
  breach_register: {
    selectMode: "ids", selectSql: "select id from app.breach_register",
    insertSql: `insert into app.breach_register (tenant_id, reference, noticed_at, nature, data_classes) values ('${tid("T1")}', 'BR-27-0099', now(), 'Oracle incident', array['contact'])`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.breach_register set updated_at = now()",
    deleteSql: `delete from app.breach_register where id = '${ID.breach.b1}'`, deleteRowId: ID.breach.b1,
  },
  breach_notifications: {
    selectMode: "ids", selectSql: "select id from app.breach_notifications",
    insertSql: `insert into app.breach_notifications (tenant_id, breach_id, recipient, sent_at, via) values ('${tid("T1")}', '${ID.breach.b1}', 'cert_in', now(), 'email')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.breach_notifications set updated_at = now()",
    deleteSql: `delete from app.breach_notifications where id = '${ID.breachNote.n1}'`, deleteRowId: ID.breachNote.n1,
  },
  breach_affected: {
    selectMode: "ids", selectSql: "select id from app.breach_affected",
    insertSql: `insert into app.breach_affected (tenant_id, breach_id, lead_id) values ('${tid("T1")}', '${ID.breach.b1}', '${ID.lead.L2}')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.breach_affected set updated_at = now()",
    deleteSql: `delete from app.breach_affected where id = '${ID.breachAffected.a1}'`, deleteRowId: ID.breachAffected.a1,
  },
  // R1-M10. Only the administrator writes templates; the other three tables have no policy at all (definer functions only).
  templates: {
    selectMode: "ids", selectSql: "select id from app.templates",
    insertSql: `insert into app.templates (tenant_id, code, name, channel, language, category, body, consent_purpose, wa_template_name, wa_approval_status) values ('${tid("T1")}', 'tmp', 'Tmp', 'whatsapp', 'en', 'utility', 'Hello', 'counselling_contact', 'tmp_name', 'draft')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.templates set updated_at = now()",
    deleteSql: `delete from app.templates where id = '${ID.template.wa}'`, deleteRowId: ID.template.wa,
  },
  // R3-M4: read by whoever may draft campaigns; no policy writes one.
  campaigns: {
    selectMode: "ids", selectSql: "select id from app.campaigns",
    insertSql: `insert into app.campaigns (tenant_id, name, view_name, filters, template_id) values ('${tid("T1")}', 'Oracle', 'Everyone', '{}', '${ID.template.sms}')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.campaigns set updated_at = now()",
    deleteSql: `delete from app.campaigns where id = '${ID.campaign.c1}'`, deleteRowId: ID.campaign.c1,
  },
  message_sends: {
    selectMode: "ids", selectSql: "select id from app.message_sends",
    insertSql: `insert into app.message_sends (tenant_id, lead_id, channel, template_id, purpose, dest_bidx) values ('${tid("T1")}', '${ID.lead.L1}', 'whatsapp', '${ID.template.wa}', 'counselling_contact', 'tmp-dest')`, insertRow: { tenant: T1, cols: { lead_id: ID.lead.L1 } },
    updateSql: "update app.message_sends set updated_at = now()",
    deleteSql: `delete from app.message_sends where id = '${ID.send.s1}'`, deleteRowId: ID.send.s1,
  },
  conversations: {
    selectMode: "ids", selectSql: "select id from app.conversations",
    insertSql: `insert into app.conversations (tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, hold_until) values ('${tid("T1")}', 'sms', 'tmp-bidx', '98xxxxxx00', decode('0506', 'hex'), now(), now(), now())`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.conversations set updated_at = now()",
    deleteSql: `delete from app.conversations where id = '${ID.conversation.c1}'`, deleteRowId: ID.conversation.c1,
  },
  abandoned_drafts: {
    selectMode: "ids", selectSql: "select application_id from app.abandoned_drafts",
    insertSql: `insert into app.abandoned_drafts (application_id, tenant_id, lead_id, abandoned_at) values ('${ID.application.a3}', '${tid("T1")}', '${ID.lead.L3}', now())`,
    insertRow: { tenant: T1, cols: { lead_id: ID.lead.L3 } },
    updateSql: "update app.abandoned_drafts set skip_code = skip_code",
    deleteSql: `delete from app.abandoned_drafts where application_id = '${ID.application.a1}'`, deleteRowId: ID.application.a1,
  },
  inbound_events: {
    selectMode: "ids", selectSql: "select id from app.inbound_events",
    insertSql: `insert into app.inbound_events (tenant_id, provider, event_id, kind, payload_enc) values ('${tid("T1")}', 'whatsapp', 'tmp-event', 'message', decode('0708', 'hex'))`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.inbound_events set attempts = attempts",
    deleteSql: `delete from app.inbound_events where id = '${ID.event.e1}'`, deleteRowId: ID.event.e1,
  },
  audit_log: {
    selectMode: "any", selectSql: "select gen_random_uuid() from app.audit_log",
    insertSql: `insert into app.audit_log (tenant_id, actor_kind, actor_id, action, prev_hash, hash) values ('${tid("T1")}', 'user', '${ID.staff.DIR}', 'insert', decode('00', 'hex'), decode('00', 'hex'))`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.audit_log set reason = 'x'",
    deleteSql: "delete from app.audit_log where id = 1", deleteRowId: "",
  },
  lead_sensitive: {
    selectMode: "ids", selectSql: "select lead_id from app.lead_sensitive",
    insertSql: `insert into app.lead_sensitive (lead_id, tenant_id, category_declared) values ('${ID.lead.L6}', '${tid("T1")}', 'general')`,
    insertRow: { tenant: T1, cols: { lead_id: ID.lead.L6 } },
    updateSql: "update app.lead_sensitive set updated_at = now()",
    deleteSql: `delete from app.lead_sensitive where lead_id = '${ID.lead.L1}'`, deleteRowId: ID.lead.L1,
  },
  fee_schedules: {
    selectMode: "ids", selectSql: "select id from app.fee_schedules",
    insertSql: `insert into app.fee_schedules (tenant_id, name) values ('${tid("T1")}', 'Tmp')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.fee_schedules set updated_at = now()",
    deleteSql: `delete from app.fee_schedules where id = '${ID.feeSchedule.f1}'`, deleteRowId: ID.feeSchedule.f1,
  },
  fee_items: {
    selectMode: "ids", selectSql: "select id from app.fee_items",
    insertSql: `insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise) values ('${tid("T1")}', '${ID.feeSchedule.f1}', 'admission_fee', 1)`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.fee_items set updated_at = now()",
    deleteSql: `delete from app.fee_items where id = '${ID.feeItem.fi1}'`, deleteRowId: ID.feeItem.fi1,
  },
  refund_policies: {
    selectMode: "ids", selectSql: "select id from app.refund_policies",
    insertSql: `insert into app.refund_policies (tenant_id, academic_year) values ('${tid("T1")}', '2098-99')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.refund_policies set updated_at = now()",
    deleteSql: `delete from app.refund_policies where id = '${ID.refundPolicy.rp1}'`, deleteRowId: ID.refundPolicy.rp1,
  },
  seat_matrix: {
    selectMode: "ids", selectSql: "select id from app.seat_matrix",
    insertSql: `insert into app.seat_matrix (tenant_id, programme_id, intake_id, category, sanctioned) values ('${tid("T1")}', '${ID.p1}', '${ID.intake1}', 'st', 1)`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.seat_matrix set updated_at = now()",
    deleteSql: `delete from app.seat_matrix where id = '${ID.seatCell.sm1}'`, deleteRowId: ID.seatCell.sm1,
  },
  merit_lists: {
    selectMode: "ids", selectSql: "select id from app.merit_lists",
    insertSql: `insert into app.merit_lists (tenant_id, programme_id, intake_id, round, category) values ('${tid("T1")}', '${ID.p1}', '${ID.intake1}', 9, 'st')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.merit_lists set updated_at = now()",
    deleteSql: `delete from app.merit_lists where id = '${ID.meritList.ml1}'`, deleteRowId: ID.meritList.ml1,
  },
  merit_rules: {
    selectMode: "ids", selectSql: "select id from app.merit_rules",
    insertSql: `insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values ('${tid("T1")}', '${ID.p1}', '${ID.intake1}', 9, '{}')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.merit_rules set updated_at = now()",
    deleteSql: `delete from app.merit_rules where id = '${ID.meritRule.r1}'`, deleteRowId: ID.meritRule.r1,
  },
  score_imports: {
    selectMode: "ids", selectSql: "select id from app.score_imports",
    insertSql: `insert into app.score_imports (tenant_id, intake_id, programme_ids, label, sha256, heading, rows_total, matched) values ('${tid("T1")}', '${ID.intake1}', '{${ID.p1}}', 'tmp', repeat('0', 64), 'Score', 0, 0)`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.score_imports set updated_at = now()",
    deleteSql: `delete from app.score_imports where id = '${ID.scoreImport.i1}'`, deleteRowId: ID.scoreImport.i1,
  },
  entrance_scores: {
    selectMode: "ids", selectSql: "select id from app.entrance_scores",
    insertSql: `insert into app.entrance_scores (tenant_id, application_id, programme_id, score, import_id) values ('${tid("T1")}', '${ID.application.a4}', '${ID.p1}', 1, '${ID.scoreImport.i1}')`, insertRow: { tenant: T1, cols: { application_id: ID.application.a4 } },
    updateSql: "update app.entrance_scores set updated_at = now()",
    deleteSql: `delete from app.entrance_scores where id = '${ID.entranceScore.s1}'`, deleteRowId: ID.entranceScore.s1,
  },
  applicants: {
    selectMode: "ids", selectSql: "select lead_id from app.applicants",
    insertSql: `insert into app.applicants (lead_id, tenant_id) values ('${ID.lead.L5}', '${tid("T1")}')`, insertRow: { tenant: T1, cols: { lead_id: ID.lead.L5 } },
    updateSql: "update app.applicants set updated_at = now()",
    deleteSql: `delete from app.applicants where lead_id = '${ID.lead.L1}'`, deleteRowId: ID.lead.L1,
  },
  applicant_sensitive: {
    selectMode: "ids", selectSql: "select lead_id from app.applicant_sensitive",
    insertSql: `insert into app.applicant_sensitive (lead_id, tenant_id) values ('${ID.lead.L5}', '${tid("T1")}')`, insertRow: { tenant: T1, cols: { lead_id: ID.lead.L5 } },
    updateSql: "update app.applicant_sensitive set updated_at = now()",
    deleteSql: `delete from app.applicant_sensitive where lead_id = '${ID.lead.L1}'`, deleteRowId: ID.lead.L1,
  },
  guardians: {
    selectMode: "ids", selectSql: "select id from app.guardians",
    insertSql: `insert into app.guardians (tenant_id, lead_id, relation) values ('${tid("T1")}', '${ID.lead.L1}', 'mother')`, insertRow: { tenant: T1, cols: { lead_id: ID.lead.L1 } },
    updateSql: "update app.guardians set updated_at = now()",
    deleteSql: `delete from app.guardians where id = '${ID.guardian.g1}'`, deleteRowId: ID.guardian.g1,
  },
  academic_records: {
    selectMode: "ids", selectSql: "select id from app.academic_records",
    insertSql: `insert into app.academic_records (tenant_id, lead_id, kind) values ('${tid("T1")}', '${ID.lead.L1}', 'class_10')`, insertRow: { tenant: T1, cols: { lead_id: ID.lead.L1 } },
    updateSql: "update app.academic_records set updated_at = now()",
    deleteSql: `delete from app.academic_records where id = '${ID.academic.ar1}'`, deleteRowId: ID.academic.ar1,
  },
  applications: {
    selectMode: "ids", selectSql: "select id from app.applications",
    insertSql: `insert into app.applications (tenant_id, lead_id, intake_id) values ('${tid("T1")}', '${ID.lead.L1}', '${ID.intake1}')`, insertRow: { tenant: T1, cols: { lead_id: ID.lead.L1, status: "draft", programme_ids: raw("'{}'::uuid[]") } },
    updateSql: "update app.applications set updated_at = now()",
    deleteSql: `delete from app.applications where id = '${ID.application.a1}'`, deleteRowId: ID.application.a1,
  },
  application_status_history: {
    selectMode: "ids", selectSql: "select id from app.application_status_history",
    insertSql: `insert into app.application_status_history (tenant_id, application_id, to_status) values ('${tid("T1")}', '${ID.application.a1}', 'submitted')`, insertRow: { tenant: T1, cols: { application_id: ID.application.a1 } },
    updateSql: "update app.application_status_history set updated_at = now()",
    deleteSql: `delete from app.application_status_history where id = '${ID.history.h1}'`, deleteRowId: ID.history.h1,
  },
  documents: {
    selectMode: "ids", selectSql: "select id from app.documents",
    insertSql: `insert into app.documents (tenant_id, application_id, doc_type, s3_key) values ('${tid("T1")}', '${ID.application.a1}', 'photo', 'tmp')`, insertRow: { tenant: T1, cols: { application_id: ID.application.a1, doc_type: "photo" } },
    updateSql: "update app.documents set updated_at = now()",
    deleteSql: `delete from app.documents where id = '${ID.document.d1}'`, deleteRowId: ID.document.d1,
  },
  deficiencies: {
    selectMode: "ids", selectSql: "select id from app.deficiencies",
    insertSql: `insert into app.deficiencies (tenant_id, application_id, doc_type, reason_code) values ('${tid("T1")}', '${ID.application.a1}', 'photo', 'missing')`, insertRow: { tenant: T1, cols: { application_id: ID.application.a1, doc_type: "photo" } },
    updateSql: "update app.deficiencies set updated_at = now()",
    deleteSql: `delete from app.deficiencies where id = '${ID.deficiency.q1}'`, deleteRowId: ID.deficiency.q1,
  },
  offers: {
    selectMode: "ids", selectSql: "select id from app.offers",
    insertSql: `insert into app.offers (tenant_id, application_id, programme_id) values ('${tid("T1")}', '${ID.application.a1}', '${ID.p1}')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.offers set updated_at = now()",
    deleteSql: `delete from app.offers where id = '${ID.offer.o1}'`, deleteRowId: ID.offer.o1,
  },
  payments: {
    selectMode: "ids", selectSql: "select id from app.payments",
    insertSql: `insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise) values ('${tid("T1")}', '${ID.application.a1}', 'applicant', 'application_fee', 1)`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.payments set updated_at = now()",
    deleteSql: `delete from app.payments where id = '${ID.payment.p1}'`, deleteRowId: ID.payment.p1,
  },
  refunds: {
    selectMode: "ids", selectSql: "select id from app.refunds",
    insertSql: `insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise) values ('${tid("T1")}', '${ID.application.a1}', '${ID.payment.p1}', 'tmp', 1)`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.refunds set updated_at = now()",
    deleteSql: `delete from app.refunds where id = '${ID.refund.r1}'`, deleteRowId: ID.refund.r1,
  },
  merit_list_entries: {
    selectMode: "ids", selectSql: "select id from app.merit_list_entries",
    insertSql: `insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, rank_category, score) values ('${tid("T1")}', '${ID.meritList.ml2}', '${ID.application.a1}', 9, 9, 1)`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.merit_list_entries set updated_at = now()",
    deleteSql: `delete from app.merit_list_entries where id = '${ID.meritEntry.e1}'`, deleteRowId: ID.meritEntry.e1,
  },
  waitlist_entries: {
    selectMode: "ids", selectSql: "select id from app.waitlist_entries",
    insertSql: `insert into app.waitlist_entries (tenant_id, programme_id, intake_id, round, category, application_id, position) values ('${tid("T1")}', '${ID.p1}', '${ID.intake1}', 1, 'gen', '${ID.application.a1}', 9)`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.waitlist_entries set updated_at = now()",
    deleteSql: `delete from app.waitlist_entries where id = '${ID.waitlist.w1}'`, deleteRowId: ID.waitlist.w1,
  },
  seat_allocations: {
    selectMode: "ids", selectSql: "select id from app.seat_allocations",
    insertSql: `insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status) values ('${tid("T1")}', '${ID.seatCell.sm1}', '${ID.application.a1}', '${ID.lead.L1}', '${ID.intake1}', 'released')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.seat_allocations set updated_at = now()",
    deleteSql: `delete from app.seat_allocations where id = '${ID.seatAllocation.sa3}'`, deleteRowId: ID.seatAllocation.sa3,
  },
  erp_handovers: {
    selectMode: "ids", selectSql: "select id from app.erp_handovers",
    insertSql: `insert into app.erp_handovers (tenant_id, batch_id) values ('${tid("T1")}', 'tmp')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.erp_handovers set updated_at = now()",
    deleteSql: `delete from app.erp_handovers where id = '${ID.handoverBatch.eh1}'`, deleteRowId: ID.handoverBatch.eh1,
  },
  application_forms: {
    selectMode: "ids", selectSql: "select id from app.application_forms",
    insertSql: `insert into app.application_forms (tenant_id, programme_id, definition) values ('${tid("T1")}', '${ID.p2}', '{"sections":[]}')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.application_forms set updated_at = now()",
    deleteSql: `delete from app.application_forms where id = '${ID.applicationForm.af1}'`, deleteRowId: ID.applicationForm.af1,
  },
  payment_checks: {
    selectMode: "ids", selectSql: "select id from app.payment_checks",
    insertSql: `insert into app.payment_checks (tenant_id, day) values ('${tid("T1")}', '2098-01-01')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.payment_checks set updated_at = now()",
    deleteSql: `delete from app.payment_checks where id = '${ID.paymentCheck.c1}'`, deleteRowId: ID.paymentCheck.c1,
  },
  payment_gaps: {
    selectMode: "ids", selectSql: "select id from app.payment_gaps",
    insertSql: `insert into app.payment_gaps (tenant_id, kind) values ('${tid("T1")}', 'check_failed')`, insertRow: { tenant: T1, cols: {} },
    updateSql: "update app.payment_gaps set updated_at = now()",
    deleteSql: `delete from app.payment_gaps where id = '${ID.paymentGap.g1}'`, deleteRowId: ID.paymentGap.g1,
  },
};

// ---- expectations ---------------------------------------------------------------------------

export type Expectation = { mode: "ids" | "count" | "any" | "insert" | "rows"; sql: string; expected: string };

function passingRows(model: Model, p: Principal, table: TableSpec, rule: Rule): Row[] {
  const rows = (fixtureRows()[table.name] ?? []) as Row[];
  const leadIds = visibleLeadIds(model, p);
  return rows.filter((r) => rulePasses(model, p, table, rule, r, () => leadIds));
}

export function expectation(model: Model, p: Principal, table: TableSpec, op: Op): Expectation {
  const tpl = TEMPLATES[table.name] as Template;
  const rule = table.ops[op];
  const leadIds = visibleLeadIds(model, p);
  switch (op) {
    case "select": {
      if (tpl.selectMode === "count") {
        // roles, permissions and role_permissions are seeded, not fixture rows: count what the rule lets through.
        const total = table.name === "roles" ? model.roles.length : table.name === "permissions" ? model.permissions.length : model.permissions.reduce((n, x) => n + Object.keys(x.grants).length, 0);
        const open = rulePasses(model, p, table, rule, { tenant: null, cols: {} }, () => leadIds);
        return { mode: "count", sql: tpl.selectSql, expected: String(open ? total : 0) };
      }
      if (tpl.selectMode === "any") {
        // The log is written by every other test row, so its rows are not fixture rows: ask only whether the rule lets a caller of this tenant through.
        const open = rulePasses(model, p, table, rule, { tenant: T1, cols: {} }, () => leadIds);
        return { mode: "any", sql: tpl.selectSql, expected: open ? "some" : "none" };
      }
      const labels = passingRows(model, p, table, rule).map((r) => r.label);
      return { mode: "ids", sql: tpl.selectSql, expected: labels.sort(byCode).join(",") };
    }
    case "insert": {
      const row = { tenant: tpl.insertRow.tenant, cols: Object.fromEntries(Object.entries(tpl.insertRow.cols).map(([k, v]) => [k, v === SELF ? p.sub : v])) };
      const ok = rulePasses(model, p, table, rule, row, () => leadIds);
      return { mode: "insert", sql: tpl.insertSql, expected: ok ? "allowed" : "denied" };
    }
    case "update": {
      const n = passingRows(model, p, table, rule).length;
      return { mode: "rows", sql: tpl.updateSql, expected: `rows:${n}` };
    }
    case "delete": {
      // The delete names one row, so a WHERE clause is present and PostgreSQL also applies the
      // select policy to find it. The row must pass both.
      const selected = passingRows(model, p, table, table.ops.select);
      const deleted = passingRows(model, p, table, rule);
      const target = (fixtureRows()[table.name] ?? []).find((r) => r.id === tpl.deleteRowId);
      // Seeded definition tables have no target row: no delete rule passes for anyone.
      const n = target && selected.some((r) => r.id === target.id) && deleted.some((r) => r.id === target.id) ? 1 : 0;
      return { mode: "rows", sql: tpl.deleteSql, expected: `rows:${n}` };
    }
  }
}

// ---- moving a lead (R1-M3 follow-up 1) ---------------------------------------------------------
// Statements that change which stage, owner or team a lead is in, or create a lead for someone else.
// An update runs over every row the caller may edit, and one row that breaks the rule fails the whole
// statement, so the expected answer is 'denied' or the number of rows the caller may edit.

export type Move =
  | { name: string; kind: "update"; sql: string; column: "stage" | "owner_id" | "team_id"; value: string }
  | { name: string; kind: "insert"; sql: string; owner: "none" | "self" | string; team: string | null };

const NEW_LEAD = `insert into app.leads (tenant_id, enquiry_ref, owner_id, team_id) values ('${tid("T1")}', 'NA-27-TMP002'`;
export const MOVES: Move[] = [
  { name: "move_stage", kind: "update", sql: "update app.leads set stage = 'contacted'", column: "stage", value: "contacted" },
  { name: "move_owner", kind: "update", sql: `update app.leads set owner_id = '${ID.staff.CNS_B}'`, column: "owner_id", value: ID.staff.CNS_B },
  { name: "move_team", kind: "update", sql: `update app.leads set team_id = '${ID.teamB}'`, column: "team_id", value: ID.teamB },
  { name: "create_own", kind: "insert", sql: `${NEW_LEAD}, app.uid(), null)`, owner: "self", team: null },
  { name: "create_own_team_a", kind: "insert", sql: `${NEW_LEAD}, app.uid(), '${ID.teamA}')`, owner: "self", team: ID.teamA },
  { name: "create_for_other", kind: "insert", sql: `${NEW_LEAD}, '${ID.staff.CNS_B}', null)`, owner: ID.staff.CNS_B, team: null },
  { name: "create_for_other_team_a", kind: "insert", sql: `${NEW_LEAD}, '${ID.staff.CNS_A}', '${ID.teamA}')`, owner: ID.staff.CNS_A, team: ID.teamA },
  { name: "create_in_team_b", kind: "insert", sql: `${NEW_LEAD}, null, '${ID.teamB}')`, owner: "none", team: ID.teamB },
];

const myTeams = (p: Principal): string[] => activeMemberships(p).flatMap((m) => (m.teamId ? [m.teamId] : []));
const moved = (s: Scope | null): Scope | null => (s ? { ...s, stageAny: true } : null);

export function moveExpectation(model: Model, p: Principal, move: Move): string {
  const leads = model.tables.find((t) => t.name === "leads") as TableSpec;
  if (move.kind === "insert") {
    const owner = move.owner === "none" ? null : move.owner === "self" ? p.sub : move.owner;
    const row = { tenant: T1, cols: { id: "tmp", owner_id: owner, team_id: move.team, stage: "new", interested_programme_ids: raw("'{}'::uuid[]") } };
    if (!rulePasses(model, p, leads, leads.ops.insert, row, () => new Set())) return "denied";
    const away = moved(rowScope(leads, row));
    if (owner !== null && owner !== p.sub && !can(model, p, "lead.assign", away)) return "denied";
    if (move.team !== null && !myTeams(p).includes(move.team) && !can(model, p, "lead.assign", away)) return "denied";
    return "allowed";
  }
  const editable = passingRows(model, p, leads, leads.ops.update);
  for (const r of editable) {
    const to = { ...r, cols: { ...r.cols, [move.column]: move.value } };
    // The policy on the new row, then the guard on an owner or team change.
    if (!can(model, p, "lead.edit", moved(rowScope(leads, to)))) return "denied";
    if (move.column !== "stage" && r.cols[move.column] !== move.value) {
      if (!can(model, p, "lead.assign", rowScope(leads, r)) || !can(model, p, "lead.assign", moved(rowScope(leads, to)))) return "denied";
    }
  }
  return `rows:${editable.length}`;
}

// What the exposed api functions return for a principal: api.whoami() names the kind of caller,
// api.list_leads() returns the same lead ids the table policy lets that caller select.
// An anonymous caller may call neither.
export type ApiExpectation = { whoami: string; listLeads: string };
export function apiExpectation(model: Model, p: Principal): ApiExpectation {
  if (p.kind === "anon") return { whoami: "denied", listLeads: "denied" };
  const leads = model.tables.find((t) => t.name === "leads") as TableSpec;
  const whoami = p.kind === "staff" ? "staff" : p.kind === "holder" ? "account_holder" : "none";
  return { whoami, listLeads: expectation(model, p, leads, "select").expected };
}

// Sort the way the database does with collate "C": by code unit.
export const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// Tables where some operation asks for aal2: the matrix also runs staff at aal1 there.
export const hasMfaRule = (t: TableSpec): boolean => Object.values(t.ops).some((r) => r.mfa);
