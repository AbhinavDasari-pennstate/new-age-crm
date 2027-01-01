// The deterministic data the generated matrix runs against, and the principals it runs as.
// The SQL here is the same for the pgTAP matrix and the PostgREST probe, so both check the
// policies against one world: two colleges (tenants), two teams, seven leads and the people around them.

import { defaultNotices } from "../enquiry/notices";

export type TenantKey = "T1" | "T2";
export type Raw = { raw: string };
export type Val = string | number | boolean | null | Raw;
export type Row = { label: string; id: string; tenant: TenantKey | null; cols: Record<string, Val> };

// A v4-shaped uuid built from one hex digit and a counter, so ids are readable in a failing diff.
export const uuid = (p: string, n: number): string => `${p.repeat(8)}-${p.repeat(4)}-4${p.repeat(3)}-8${p.repeat(3)}-${String(n).padStart(12, "0")}`;
export const raw = (sql: string): Raw => ({ raw: sql });
const arr = (ids: string[]): Raw => raw(ids.length === 0 ? "'{}'::uuid[]" : `array[${ids.map((i) => `'${i}'`).join(", ")}]::uuid[]`);
const textArr = (xs: string[]): Raw => raw(xs.length === 0 ? "'{}'::text[]" : `array[${xs.map((x) => `'${x}'`).join(", ")}]::text[]`);

export const TENANT: Record<TenantKey, string> = { T1: uuid("1", 1), T2: uuid("1", 2) };

export const ID = {
  teamA: uuid("2", 1), teamB: uuid("2", 2), teamX: uuid("2", 3), teamDisposable: uuid("2", 4),
  p1: uuid("3", 1), p2: uuid("3", 2), pX: uuid("3", 3), pDisposable: uuid("3", 4),
  campus1: uuid("c", 1), campusX: uuid("c", 2), campusDisposable: uuid("c", 3),
  dept1: uuid("d", 1), deptX: uuid("d", 2), deptDisposable: uuid("d", 3),
  intake1: uuid("e", 1), intakeX: uuid("e", 2), intakeDisposable: uuid("e", 3),
  subProc1: uuid("f", 11), subProcX: uuid("f", 12), subProcDisposable: uuid("f", 13),
  staff: {
    DIR: uuid("4", 1), LDR: uuid("4", 2), ADM: uuid("4", 3), DPO: uuid("4", 4), TL_A: uuid("4", 5), TL_B: uuid("4", 6),
    CNS_A: uuid("4", 7), CNS_B: uuid("4", 8), TC: uuid("4", 9), STAFF_X: uuid("4", 10), SPARE_STAFF: uuid("4", 11), STAFF_DISPOSABLE: uuid("4", 12), STAFF_BARE: uuid("4", 13),
    SCR: uuid("4", 14), MOF: uuid("4", 15), ACC: uuid("4", 16), MKM: uuid("4", 17), MKE: uuid("4", 18),
  },
  holder: { APL: uuid("5", 1), GRD: uuid("5", 2), PAR_ADULT: uuid("5", 3), HOLDER_X: uuid("5", 4), SPARE_HOLDER: uuid("5", 5), NOBODY: uuid("6", 1) },
  lead: { L1: uuid("7", 1), L2: uuid("7", 2), L3: uuid("7", 3), L4: uuid("7", 4), L5: uuid("7", 5), L6: uuid("7", 6), LX: uuid("7", 7) },
  grant: { appliedDir: uuid("a", 1), inviteCns: uuid("a", 2), otherCollege: uuid("a", 3) },
  stage: { new: uuid("b", 1), contacted: uuid("b", 2), lost: uuid("b", 3), disposable: uuid("b", 4), x: uuid("b", 5) },
  rule: { a: uuid("b", 11), b: uuid("b", 12), disposable: uuid("b", 13), x: uuid("b", 14) },
  interaction: { L1: uuid("b", 21), L2: uuid("b", 22), L3: uuid("b", 23), L6: uuid("b", 24), LX: uuid("b", 25) },
  task: { L1: uuid("b", 31), L2: uuid("b", 32), L3: uuid("b", 33), LX: uuid("b", 34) },
  view: { cnsA: uuid("b", 41), tlATeam: uuid("b", 42), tlB: uuid("b", 43), x: uuid("b", 44) },
  notice: { n1: uuid("b", 51), nX: uuid("b", 52) },
  consent: { c1: uuid("f", 1), c2: uuid("f", 2), c3: uuid("f", 3), cX: uuid("f", 4) },
  parentStart: { ps1: uuid("0", 1), psX: uuid("0", 2) },
  caseL4: uuid("0", 3), noticeL4: uuid("0", 4),
  importRun: { r1: uuid("b", 61), rX: uuid("b", 62) },
  nbaSet: { v1: uuid("b", 71), vX: uuid("b", 72) },
  dismissal: { cnsA: uuid("b", 81), tc: uuid("b", 82), x: uuid("b", 83) },
  push: { cnsA: uuid("b", 91), tc: uuid("b", 92), x: uuid("b", 93) },
  // R1-M10: messaging.
  template: { sms: uuid("b", 101), wa: uuid("b", 102), x: uuid("b", 103) },
  conversation: { c1: uuid("b", 111), x: uuid("b", 112) },
  send: { s1: uuid("b", 121), x: uuid("b", 122) },
  event: { e1: uuid("b", 131), x: uuid("b", 132) },
  // R1-M12: privacy requests, retention rules and queued notices (ids kept apart from the other milestones').
  request: { r1: uuid("b", 141), r2: uuid("b", 142), rX: uuid("b", 143) },
  retention: { rp1: uuid("b", 144), rp2: uuid("b", 145), rpX: uuid("b", 146) },
  privNotice: { pn1: uuid("b", 147), pnX: uuid("b", 148) },
  // R1-M13: the signed agreement, an incident, the notice sent for it and the profile it touched, with the other college's.
  agreement: { a1: uuid("b", 151), aX: uuid("b", 152) },
  breach: { b1: uuid("b", 153), bX: uuid("b", 154) },
  breachNote: { n1: uuid("b", 155), nX: uuid("b", 156) },
  breachAffected: { a1: uuid("b", 157), aX: uuid("b", 158) },
  // R2-M1: the applications and what hangs off them.
  application: { a1: uuid("b", 201), a3: uuid("b", 203), a4: uuid("b", 204), aX: uuid("b", 205) },
  history: { h1: uuid("b", 211), h3: uuid("b", 213), h4: uuid("b", 214), hX: uuid("b", 215) },
  document: { d1: uuid("b", 221), d1c: uuid("b", 222), d3: uuid("b", 223), d4i: uuid("b", 224), dX: uuid("b", 225), d1o: uuid("b", 226) },
  deficiency: { q1: uuid("b", 371), q1c: uuid("b", 372), q3: uuid("b", 373), q4i: uuid("b", 374), qX: uuid("b", 375), q1o: uuid("b", 376) },
  fileDeletion: { fd1: uuid("b", 227), fdX: uuid("b", 228) },
  offer: { o1: uuid("b", 231), o3: uuid("b", 233), o4: uuid("b", 234), oX: uuid("b", 235) },
  payment: { p1: uuid("b", 241), p3: uuid("b", 243), p4: uuid("b", 244), pX: uuid("b", 245) },
  refund: { r1: uuid("b", 251), r3: uuid("b", 253), rX: uuid("b", 255) },
  meritList: { ml1: uuid("b", 261), ml2: uuid("b", 262), mlX: uuid("b", 263) },
  meritRule: { r1: uuid("b", 381), r2: uuid("b", 382), rX: uuid("b", 383) },
  scoreImport: { i1: uuid("b", 391), iX: uuid("b", 392) },
  entranceScore: { s1: uuid("b", 401), s3: uuid("b", 403), sX: uuid("b", 405) },
  meritEntry: { e1: uuid("b", 271), e3: uuid("b", 273), eX: uuid("b", 275) },
  waitlist: { w1: uuid("b", 281), w3: uuid("b", 283), wX: uuid("b", 285) },
  seatCell: { sm1: uuid("b", 291), sm2: uuid("b", 292), smX: uuid("b", 293) },
  seatAllocation: { sa3: uuid("b", 301), sa4: uuid("b", 302), saX: uuid("b", 303) },
  guardian: { g1: uuid("b", 311), g2: uuid("b", 312), g3: uuid("b", 313), g4: uuid("b", 314), gX: uuid("b", 315) },
  academic: { ar1: uuid("b", 321), ar2: uuid("b", 322), ar3: uuid("b", 323), ar4: uuid("b", 324), arX: uuid("b", 325) },
  feeSchedule: { f1: uuid("b", 331), fX: uuid("b", 332) },
  feeItem: { fi1: uuid("b", 333), fiX: uuid("b", 334) },
  refundPolicy: { rp1: uuid("b", 335), rpX: uuid("b", 336) },
  handoverBatch: { eh1: uuid("b", 341), ehX: uuid("b", 342) },
  applicationForm: { af1: uuid("b", 351), afX: uuid("b", 352) },
  paymentCheck: { c1: uuid("b", 411), cX: uuid("b", 412) },
  paymentGap: { g1: uuid("b", 415), gX: uuid("b", 416) },
  // R3-M4: one campaign per college.
  campaign: { c1: uuid("b", 421), cX: uuid("b", 422) },
};

// A valid Next best action rule set and its settings (the database refuses one without every rule once), as SQL literals.
export const NBA_RULES_SQL = `'[{"code":"follow_up_overdue","enabled":true},{"code":"follow_up_today","enabled":true},{"code":"chase_fee","enabled":true},{"code":"remind_draft","enabled":true},{"code":"call_new","enabled":true},{"code":"quiet","enabled":true}]'::jsonb`;
export const NBA_PARAMS_SQL = `'{"call_after_hours":2,"quiet_days":3,"dismiss_days":3,"remind_days":3}'::jsonb`;

// A valid notice body (the database refuses one without its fields and purposes), as a SQL literal.
// It carries the section for parents too (R1-M7), so the flow tests can start a child through the real functions: the parent
// section is the product's own English one, which the database and the TypeScript rules both accept.
export const NOTICE_BODY = JSON.stringify({
  title: "Notice", intro: "Why we ask", withdrawal: "Withdraw any time",
  parent: defaultNotices({ en: "The college", hi: "The college" }).en.parent,
  fields: [{ key: "name", label: "Name" }],
  purposes: [
    { purpose: "counselling_contact", label: "Counselling", detail: "We contact you about your enquiry", required: true },
    { purpose: "marketing_email", label: "Email", detail: "News by email", required: false },
  ],
});
export const NOTICE_BODY_SQL = `'${NOTICE_BODY.replace(/'/g, "''")}'::jsonb`;

export type StaffKey = "DIR" | "LDR" | "ADM" | "DPO" | "TL_A" | "TL_B" | "CNS_A" | "CNS_B" | "TC" | "SCR" | "MOF" | "ACC" | "MKM" | "MKE" | "STAFF_X" | "STAFF_DISPOSABLE" | "STAFF_BARE";
export type Membership = { label: string; id: string; staff: StaffKey; role: string; tenant: TenantKey; teamId: string | null; programmeIds: string[]; queueStages: string[] };

export const MEMBERSHIPS: Membership[] = [
  { label: "m:DIR", id: uuid("8", 1), staff: "DIR", role: "DIR", tenant: "T1", teamId: null, programmeIds: [], queueStages: [] },
  { label: "m:LDR", id: uuid("8", 2), staff: "LDR", role: "LDR", tenant: "T1", teamId: null, programmeIds: [], queueStages: [] },
  { label: "m:ADM", id: uuid("8", 3), staff: "ADM", role: "ADM", tenant: "T1", teamId: null, programmeIds: [], queueStages: [] },
  { label: "m:DPO", id: uuid("8", 4), staff: "DPO", role: "DPO", tenant: "T1", teamId: null, programmeIds: [], queueStages: [] },
  { label: "m:TL_A", id: uuid("8", 5), staff: "TL_A", role: "TL", tenant: "T1", teamId: ID.teamA, programmeIds: [], queueStages: [] },
  { label: "m:TL_B", id: uuid("8", 6), staff: "TL_B", role: "TL", tenant: "T1", teamId: ID.teamB, programmeIds: [], queueStages: [] },
  { label: "m:CNS_A", id: uuid("8", 7), staff: "CNS_A", role: "CNS", tenant: "T1", teamId: ID.teamA, programmeIds: [], queueStages: [] },
  { label: "m:CNS_B", id: uuid("8", 8), staff: "CNS_B", role: "CNS", tenant: "T1", teamId: ID.teamB, programmeIds: [], queueStages: [] },
  { label: "m:TC", id: uuid("8", 9), staff: "TC", role: "TC", tenant: "T1", teamId: ID.teamA, programmeIds: [ID.p1], queueStages: ["new"] },
  { label: "m:STAFF_X", id: uuid("8", 10), staff: "STAFF_X", role: "DIR", tenant: "T2", teamId: null, programmeIds: [], queueStages: [] },
  { label: "m:STAFF_DISPOSABLE", id: uuid("8", 11), staff: "STAFF_DISPOSABLE", role: "CNS", tenant: "T1", teamId: ID.teamA, programmeIds: [], queueStages: [] },
  // R2: the scrutiny and accounts officers work a queue (an application status) in P1; the merit and offers officer holds P2.
  { label: "m:SCR", id: uuid("8", 12), staff: "SCR", role: "SCR", tenant: "T1", teamId: null, programmeIds: [ID.p1], queueStages: ["under_scrutiny"] },
  { label: "m:MOF", id: uuid("8", 13), staff: "MOF", role: "MOF", tenant: "T1", teamId: null, programmeIds: [ID.p2], queueStages: [] },
  { label: "m:ACC", id: uuid("8", 14), staff: "ACC", role: "ACC", tenant: "T1", teamId: null, programmeIds: [ID.p1], queueStages: ["under_scrutiny"] },
  // R3: marketing reads every lead of the college, masked, so neither has a team, programmes or a queue.
  { label: "m:MKM", id: uuid("8", 15), staff: "MKM", role: "MKM", tenant: "T1", teamId: null, programmeIds: [], queueStages: [] },
  { label: "m:MKE", id: uuid("8", 16), staff: "MKE", role: "MKE", tenant: "T1", teamId: null, programmeIds: [], queueStages: [] },
];

const STAFF_NAMES: Record<StaffKey, string> = {
  DIR: "Dir Test", LDR: "Ldr Test", ADM: "Adm Test", DPO: "Dpo Test", TL_A: "Tl A Test", TL_B: "Tl B Test",
  CNS_A: "Cns A Test", CNS_B: "Cns B Test", TC: "Tc Test", SCR: "Scr Test", MOF: "Mof Test", ACC: "Acc Test", MKM: "Mkm Test", MKE: "Mke Test", STAFF_X: "Staff X Test", STAFF_DISPOSABLE: "Disposable Staff", STAFF_BARE: "Staff Without Role",
};
const STAFF_TENANT = (k: StaffKey): TenantKey => (k === "STAFF_X" ? "T2" : "T1");

export type Link = { label: string; id: string; holder: HolderKey; lead: keyof typeof ID.lead; relation: string; owner: boolean; canView: boolean; canPay: boolean; tenant: TenantKey };
export type HolderKey = "APL" | "GRD" | "PAR_ADULT" | "HOLDER_X";
export const HOLDERS: { key: HolderKey; kind: "self" | "parent"; tenant: TenantKey }[] = [
  { key: "APL", kind: "self", tenant: "T1" },
  { key: "GRD", kind: "parent", tenant: "T1" },
  { key: "PAR_ADULT", kind: "parent", tenant: "T1" },
  { key: "HOLDER_X", kind: "self", tenant: "T2" },
];
export const LINKS: Link[] = [
  { label: "link:APL:L1", id: uuid("9", 1), holder: "APL", lead: "L1", relation: "self", owner: true, canView: true, canPay: true, tenant: "T1" },
  { label: "link:GRD:L4", id: uuid("9", 2), holder: "GRD", lead: "L4", relation: "parent", owner: true, canView: true, canPay: true, tenant: "T1" },
  { label: "link:PAR_ADULT:L1", id: uuid("9", 3), holder: "PAR_ADULT", lead: "L1", relation: "parent", owner: false, canView: false, canPay: true, tenant: "T1" },
  { label: "link:HOLDER_X:LX", id: uuid("9", 4), holder: "HOLDER_X", lead: "LX", relation: "self", owner: true, canView: true, canPay: true, tenant: "T2" },
];

export type LeadKey = keyof typeof ID.lead;
export type LeadFx = { key: LeadKey; tenant: TenantKey; owner: StaffKey | null; teamId: string | null; stage: string; programmeIds: string[]; dob: string | null; hasContact: boolean };
export const LEADS: LeadFx[] = [
  { key: "L1", tenant: "T1", owner: "CNS_A", teamId: ID.teamA, stage: "new", programmeIds: [ID.p1], dob: "2000-01-01", hasContact: true },
  { key: "L2", tenant: "T1", owner: "TL_A", teamId: ID.teamA, stage: "contacted", programmeIds: [ID.p1], dob: "2001-02-02", hasContact: true },
  { key: "L3", tenant: "T1", owner: "CNS_B", teamId: ID.teamB, stage: "new", programmeIds: [ID.p2], dob: "2002-03-03", hasContact: true },
  { key: "L4", tenant: "T1", owner: "CNS_A", teamId: ID.teamA, stage: "new", programmeIds: [ID.p2], dob: "2012-05-05", hasContact: true },
  { key: "L5", tenant: "T1", owner: "TL_B", teamId: ID.teamB, stage: "new", programmeIds: [ID.p1], dob: "2003-04-04", hasContact: true },
  { key: "L6", tenant: "T1", owner: null, teamId: ID.teamA, stage: "new", programmeIds: [ID.p1, ID.p2], dob: "2004-06-06", hasContact: false },
  { key: "LX", tenant: "T2", owner: "STAFF_X", teamId: ID.teamX, stage: "new", programmeIds: [ID.pX], dob: "2000-07-07", hasContact: true },
];

// Every row of the fixture, by table. Parents come before children.
export function fixtureRows(): Record<string, Row[]> {
  const t = (k: TenantKey) => TENANT[k];
  const rows: Record<string, Row[]> = {};
  rows.tenants = [
    { label: "T1", id: TENANT.T1, tenant: "T1", cols: { id: TENANT.T1, name: "College One" } },
    { label: "T2", id: TENANT.T2, tenant: "T2", cols: { id: TENANT.T2, name: "College Two" } },
  ];
  const simple = (table: string, entries: [string, string, TenantKey, Record<string, Val>][]) => {
    rows[table] = entries.map(([label, id, tenant, extra]) => ({ label, id, tenant, cols: { id, tenant_id: t(tenant), ...extra } }));
  };
  simple("campuses", [["C1", ID.campus1, "T1", { name: "Main Campus" }], ["CX", ID.campusX, "T2", { name: "Other Campus" }], ["C_DISPOSABLE", ID.campusDisposable, "T1", { name: "Disposable Campus" }]]);
  // The register (R1-M2): the columns the table requires, and nothing the seed function adds, so the matrix counts its own rows.
  const subProcessor = (vendor: string, order: number): Record<string, Val> => ({
    vendor, sort_order: order, purpose: "Register entry", data_classes: raw("array['phone_number']"), processing_location: "India", country: "India", residency: "india",
  });
  simple("sub_processors", [
    ["SP1", ID.subProc1, "T1", subProcessor("Provider One", 1)],
    ["SPX", ID.subProcX, "T2", subProcessor("Other College Provider", 1)],
    ["SP_DISPOSABLE", ID.subProcDisposable, "T1", subProcessor("Disposable Provider", 2)],
  ]);
  simple("departments", [["D1", ID.dept1, "T1", { name: "Computing", campus_id: ID.campus1 }], ["DX", ID.deptX, "T2", { name: "Other Dept", campus_id: ID.campusX }], ["D_DISPOSABLE", ID.deptDisposable, "T1", { name: "Disposable Dept" }]]);
  simple("programmes", [
    ["P1", ID.p1, "T1", { name: "BSc Computing", level: "UG", department_id: ID.dept1 }],
    ["P2", ID.p2, "T1", { name: "MSc Data", level: "PG", department_id: ID.dept1 }],
    ["PX", ID.pX, "T2", { name: "Other Programme", level: "UG", department_id: ID.deptX }],
    ["P_DISPOSABLE", ID.pDisposable, "T1", { name: "Disposable Programme", level: "UG" }],
  ]);
  simple("intakes", [["I1", ID.intake1, "T1", { academic_year: "2027-28" }], ["IX", ID.intakeX, "T2", { academic_year: "2027-28" }], ["I_DISPOSABLE", ID.intakeDisposable, "T1", { academic_year: "2099-00" }]]);
  simple("teams", [
    ["TeamA", ID.teamA, "T1", { name: "Team A", programme_ids: arr([ID.p1]) }],
    ["TeamB", ID.teamB, "T1", { name: "Team B", programme_ids: arr([ID.p2]) }],
    ["TeamX", ID.teamX, "T2", { name: "Team X", programme_ids: arr([ID.pX]) }],
    ["TeamDisposable", ID.teamDisposable, "T1", { name: "Disposable Team" }],
  ]);
  rows.staff_users = (Object.keys(STAFF_NAMES) as StaffKey[]).map((k) => ({
    label: k, id: ID.staff[k], tenant: STAFF_TENANT(k),
    cols: { id: ID.staff[k], tenant_id: t(STAFF_TENANT(k)), name: STAFF_NAMES[k], work_email: `${k.toLowerCase()}@college.invalid`, status: "active" },
  }));
  rows.memberships = MEMBERSHIPS.map((m) => ({
    label: m.label, id: m.id, tenant: m.tenant,
    cols: {
      id: m.id, tenant_id: t(m.tenant), staff_user_id: ID.staff[m.staff], role_id: raw(`(select id from app.roles where code = '${m.role}')`),
      team_id: m.teamId, programme_ids: arr(m.programmeIds), queue_stages: textArr(m.queueStages),
    },
  }));
  // The grant list of Users and Roles. The director's own membership came from a second-approved grant (the
  // approver here is the DPO only because the fixture has one administrator), one invitation waits to be claimed,
  // and one row belongs to the other college.
  const dirMembership = MEMBERSHIPS.find((m) => m.staff === "DIR") as Membership;
  rows.membership_grants = [
    {
      label: "G_APPLIED_DIR", id: ID.grant.appliedDir, tenant: "T1",
      cols: {
        id: ID.grant.appliedDir, tenant_id: t("T1"), target_staff_user_id: ID.staff.DIR, role_id: raw("(select id from app.roles where code = 'DIR')"),
        second_approval_required: true, requested_by: ID.staff.ADM, approved_by: ID.staff.DPO, status: "applied", applied_membership_id: dirMembership.id,
      },
    },
    {
      label: "G_INVITE_CNS", id: ID.grant.inviteCns, tenant: "T1",
      cols: {
        id: ID.grant.inviteCns, tenant_id: t("T1"), target_email: "new.hire@college.invalid", target_name: "New Hire", role_id: raw("(select id from app.roles where code = 'CNS')"),
        requested_by: ID.staff.ADM, status: "approved",
      },
    },
    {
      label: "G_OTHER_COLLEGE", id: ID.grant.otherCollege, tenant: "T2",
      cols: {
        id: ID.grant.otherCollege, tenant_id: t("T2"), target_email: "someone@other.invalid", role_id: raw("(select id from app.roles where code = 'CNS')"),
        requested_by: ID.staff.STAFF_X, status: "approved",
      },
    },
  ];
  // A parent account is a verified parent: the database refuses a parent link to anyone else (R1-M7).
  rows.account_holders = HOLDERS.map((h) => ({
    label: h.key, id: ID.holder[h.key], tenant: h.tenant,
    cols: { id: ID.holder[h.key], tenant_id: t(h.tenant), name: `${h.key} Test`, kind: h.kind, ...(h.kind === "parent" ? { digilocker_ref: "fixture-token", digilocker_verified_at: raw("now()") } : {}) },
  }));
  rows.leads = LEADS.map((l, i) => ({
    label: l.key, id: ID.lead[l.key], tenant: l.tenant,
    cols: {
      id: ID.lead[l.key], tenant_id: t(l.tenant), first_name: `First${l.key}`, last_name: `Last${l.key}`,
      phone_masked: `98xxxxxx0${i + 1}`, email_masked: `f***@g***.com`, stage: l.stage, owner_id: l.owner ? ID.staff[l.owner] : null,
      team_id: l.teamId, interested_programme_ids: arr(l.programmeIds), dob_declared: l.dob,
    },
  }));
  rows.lead_contact = LEADS.filter((l) => l.hasContact).map((l) => ({
    label: l.key, id: ID.lead[l.key], tenant: l.tenant,
    cols: { lead_id: ID.lead[l.key], tenant_id: t(l.tenant), phone_enc: raw("decode('0102', 'hex')"), email_enc: raw("decode('0304', 'hex')") },
  }));
  rows.lead_sensitive = LEADS.filter((l) => l.hasContact).map((l) => ({
    label: l.key, id: ID.lead[l.key], tenant: l.tenant,
    cols: { lead_id: ID.lead[l.key], tenant_id: t(l.tenant), category_declared: "general", pwd_flag: false, family_income_band: "band-2" },
  }));
  rows.account_profile_links = LINKS.map((k) => ({
    label: k.label, id: k.id, tenant: k.tenant,
    cols: {
      id: k.id, tenant_id: t(k.tenant), account_holder_id: ID.holder[k.holder], lead_id: ID.lead[k.lead], relation: k.relation,
      owner: k.owner, can_view: k.canView, can_pay: k.canPay, consent_giver: k.owner,
    },
  }));
  // R1-M8. Setup: three stages for the home college (one with a sub-reason), a spare one to delete, one for the other college.
  const subReason = raw(`'[{"code":"fees","name_en":"Fees","name_hi":"Fees"}]'::jsonb`);
  rows.stages = [
    { label: "S_NEW", id: ID.stage.new, tenant: "T1", cols: { id: ID.stage.new, tenant_id: t("T1"), code: "new", name_en: "New", name_hi: "New", position: 10, kind: "open" } },
    { label: "S_CONTACTED", id: ID.stage.contacted, tenant: "T1", cols: { id: ID.stage.contacted, tenant_id: t("T1"), code: "contacted", name_en: "Contacted", name_hi: "Contacted", position: 20, kind: "open" } },
    { label: "S_LOST", id: ID.stage.lost, tenant: "T1", cols: { id: ID.stage.lost, tenant_id: t("T1"), code: "lost", name_en: "Lost", name_hi: "Lost", position: 30, kind: "closed", sub_reasons: subReason } },
    { label: "S_DISPOSABLE", id: ID.stage.disposable, tenant: "T1", cols: { id: ID.stage.disposable, tenant_id: t("T1"), code: "spare", name_en: "Spare", name_hi: "Spare", position: 40, kind: "open" } },
    { label: "S_X", id: ID.stage.x, tenant: "T2", cols: { id: ID.stage.x, tenant_id: t("T2"), code: "new", name_en: "New", name_hi: "New", position: 10, kind: "open" } },
  ];
  rows.assignment_rules = [
    { label: "R_A", id: ID.rule.a, tenant: "T1", cols: { id: ID.rule.a, tenant_id: t("T1"), name: "Computing", team_id: ID.teamA, programme_ids: arr([ID.p1]), priority: 10 } },
    { label: "R_B", id: ID.rule.b, tenant: "T1", cols: { id: ID.rule.b, tenant_id: t("T1"), name: "Everything else", team_id: ID.teamB, priority: 20 } },
    { label: "R_DISPOSABLE", id: ID.rule.disposable, tenant: "T1", cols: { id: ID.rule.disposable, tenant_id: t("T1"), name: "Spare", team_id: ID.teamB, priority: 30 } },
    { label: "R_X", id: ID.rule.x, tenant: "T2", cols: { id: ID.rule.x, tenant_id: t("T2"), name: "Other college", team_id: ID.teamX, priority: 10 } },
  ];
  const lead = (k: LeadKey) => ({ lead_id: ID.lead[k], tenant_id: t(LEADS.find((l) => l.key === k)?.tenant ?? "T1") });
  rows.interactions = [
    { label: "I_L1", id: ID.interaction.L1, tenant: "T1", cols: { id: ID.interaction.L1, ...lead("L1"), kind: "call" } },
    { label: "I_L2", id: ID.interaction.L2, tenant: "T1", cols: { id: ID.interaction.L2, ...lead("L2"), kind: "note" } },
    { label: "I_L3", id: ID.interaction.L3, tenant: "T1", cols: { id: ID.interaction.L3, ...lead("L3"), kind: "call" } },
    { label: "I_L6", id: ID.interaction.L6, tenant: "T1", cols: { id: ID.interaction.L6, ...lead("L6"), kind: "created" } },
    { label: "I_LX", id: ID.interaction.LX, tenant: "T2", cols: { id: ID.interaction.LX, ...lead("LX"), kind: "call" } },
  ];
  const due = raw("now() + interval '1 day'");
  rows.tasks = [
    { label: "K_L1", id: ID.task.L1, tenant: "T1", cols: { id: ID.task.L1, ...lead("L1"), due_at: due } },
    { label: "K_L2", id: ID.task.L2, tenant: "T1", cols: { id: ID.task.L2, ...lead("L2"), due_at: due } },
    { label: "K_L3", id: ID.task.L3, tenant: "T1", cols: { id: ID.task.L3, ...lead("L3"), due_at: due } },
    { label: "K_LX", id: ID.task.LX, tenant: "T2", cols: { id: ID.task.LX, ...lead("LX"), due_at: due } },
  ];
  rows.saved_views = [
    { label: "V_CNS_A", id: ID.view.cnsA, tenant: "T1", cols: { id: ID.view.cnsA, tenant_id: t("T1"), owner_id: ID.staff.CNS_A, name: "My leads" } },
    { label: "V_TL_A_TEAM", id: ID.view.tlATeam, tenant: "T1", cols: { id: ID.view.tlATeam, tenant_id: t("T1"), owner_id: ID.staff.TL_A, team_id: ID.teamA, name: "Team A hot" } },
    { label: "V_TL_B", id: ID.view.tlB, tenant: "T1", cols: { id: ID.view.tlB, tenant_id: t("T1"), owner_id: ID.staff.TL_B, name: "Mine too" } },
    { label: "V_X", id: ID.view.x, tenant: "T2", cols: { id: ID.view.x, tenant_id: t("T2"), owner_id: ID.staff.STAFF_X, name: "Other college" } },
  ];
  rows.consent_notices = [
    { label: "N1", id: ID.notice.n1, tenant: "T1", cols: { id: ID.notice.n1, tenant_id: t("T1"), version: 1, language: "en", body: raw(NOTICE_BODY_SQL) } },
    { label: "NX", id: ID.notice.nX, tenant: "T2", cols: { id: ID.notice.nX, tenant_id: t("T2"), version: 1, language: "en", body: raw(NOTICE_BODY_SQL) } },
  ];
  // One given consent on the owner's profile of L1, L2 and L4 (the parent's), and one in the other college.
  const consent = (label: string, id: string, tenant: TenantKey, lead: LeadKey, notice: string, relation: string): Row => ({
    label, id, tenant,
    cols: {
      id, tenant_id: t(tenant), lead_id: ID.lead[lead], purpose: "counselling_contact", given_at: raw("now()"), notice_id: notice, channel: "web_enquiry", given_by_relation: relation,
    },
  });
  rows.consents = [
    consent("c1", ID.consent.c1, "T1", "L1", ID.notice.n1, "self"),
    consent("c2", ID.consent.c2, "T1", "L2", ID.notice.n1, "self"),
    consent("c3", ID.consent.c3, "T1", "L4", ID.notice.n1, "parent"),
    consent("cX", ID.consent.cX, "T2", "LX", ID.notice.nX, "self"),
  ];
  rows.parent_starts = [
    { label: "PS1", id: ID.parentStart.ps1, tenant: "T1", cols: { id: ID.parentStart.ps1, tenant_id: t("T1"), link_ref: "00000000000000a1" } },
    { label: "PSX", id: ID.parentStart.psX, tenant: "T2", cols: { id: ID.parentStart.psX, tenant_id: t("T2"), link_ref: "00000000000000a2" } },
  ];
  // L4 is the minor whose guardian owns the profile. The fixture gives it an open turning-18 case, with one notice waiting,
  // and the retirement of its parent consent c3, so the three tables of the handover have a row each to be read or refused.
  rows.handover_cases = [
    { label: "CaseL4", id: ID.caseL4, tenant: "T1", cols: { id: ID.caseL4, tenant_id: t("T1"), lead_id: ID.lead.L4, parent_account_id: ID.holder.GRD, opened_on: raw("date '2099-01-01'"), window_ends_on: raw("date '2099-01-31'") } },
  ];
  rows.handover_notices = [
    { label: "NoticeL4", id: ID.noticeL4, tenant: "T1", cols: { id: ID.noticeL4, tenant_id: t("T1"), case_id: ID.caseL4, audience: "parent", kind: "first", due_on: raw("date '2099-01-01'") } },
  ];
  rows.consent_supersessions = [
    { label: "c3", id: ID.consent.c3, tenant: "T1", cols: { consent_id: ID.consent.c3, tenant_id: t("T1"), lead_id: ID.lead.L4 } },
  ];
  // R1-M9. One import run of the home college and one of the other; the first rule set of each college; a dismissal each by a counsellor
  // and the tele-caller, and one of the other college; a push subscription for the same three people.
  rows.import_runs = [
    { label: "IR1", id: ID.importRun.r1, tenant: "T1", cols: { id: ID.importRun.r1, tenant_id: t("T1"), source: "Kochi fair" } },
    { label: "IRX", id: ID.importRun.rX, tenant: "T2", cols: { id: ID.importRun.rX, tenant_id: t("T2"), source: "Other college fair" } },
  ];
  rows.nba_rule_sets = [
    { label: "NB1", id: ID.nbaSet.v1, tenant: "T1", cols: { id: ID.nbaSet.v1, tenant_id: t("T1"), version: 1, rules: raw(NBA_RULES_SQL), params: raw(NBA_PARAMS_SQL) } },
    { label: "NBX", id: ID.nbaSet.vX, tenant: "T2", cols: { id: ID.nbaSet.vX, tenant_id: t("T2"), version: 1, rules: raw(NBA_RULES_SQL), params: raw(NBA_PARAMS_SQL) } },
  ];
  const dismissal = (label: string, id: string, tenant: TenantKey, lead: LeadKey, staff: StaffKey): Row => ({
    label, id, tenant, cols: { id, tenant_id: t(tenant), lead_id: ID.lead[lead], staff_id: ID.staff[staff], rule_code: "quiet", rule_version: 0, reason: "other" },
  });
  rows.nba_dismissals = [
    dismissal("ND_CNS_A", ID.dismissal.cnsA, "T1", "L1", "CNS_A"),
    dismissal("ND_TC", ID.dismissal.tc, "T1", "L6", "TC"),
    dismissal("ND_X", ID.dismissal.x, "T2", "LX", "STAFF_X"),
  ];
  const push = (label: string, id: string, tenant: TenantKey, staff: StaffKey, slug: string): Row => ({
    label, id, tenant,
    cols: { id, tenant_id: t(tenant), staff_id: ID.staff[staff], endpoint: `https://push.example/${slug}`, p256dh: "AAAAAAAAAAAAAAAAAAAAAAAA", auth: "BBBBBBBBBBBBBBBBBBBBBBBB" },
  });
  rows.push_subscriptions = [
    push("PS_CNS_A", ID.push.cnsA, "T1", "CNS_A", "cns-a"),
    push("PS_TC", ID.push.tc, "T1", "TC", "tc"),
    push("PS_X", ID.push.x, "T2", "STAFF_X", "x"),
  ];
  // R1-M10. Two templates for the home college (an SMS one that needs DND, a WhatsApp one) and one for the other college.
  const template = (label: string, id: string, tenant: TenantKey, cols: Record<string, Val>): Row => ({
    label, id, tenant, cols: { id, tenant_id: t(tenant), language: "en", ...cols },
  });
  rows.templates = [
    template("TPL_SMS", ID.template.sms, "T1", {
      code: "promo_sms", name: "Open day", channel: "sms", category: "marketing", body: "Open day on Sat. {#var#}", variable_count: 1, consent_purpose: "marketing_sms",
      dlt_template_id: "1107170000000000001", dlt_header: "NEWAGE", dlt_category: "promotional",
    }),
    template("TPL_WA", ID.template.wa, "T1", {
      code: "update_wa", name: "Application update", channel: "whatsapp", category: "utility", body: "Hi {{1}}, your application has moved on.", variable_count: 1,
      consent_purpose: "counselling_contact", wa_template_name: "application_update", wa_approval_status: "approved",
    }),
    template("TPL_X", ID.template.x, "T2", {
      code: "update_wa", name: "Other college", channel: "whatsapp", category: "utility", body: "Hello", variable_count: 0, consent_purpose: "counselling_contact",
      wa_template_name: "other_update", wa_approval_status: "draft",
    }),
  ];
  // R3-M4: one draft campaign per college.
  const campaign = (label: string, id: string, tenant: TenantKey, templateId: string): Row => ({
    label, id, tenant, cols: { id, tenant_id: t(tenant), name: "Open day", view_name: "Everyone", filters: raw("'{}'::jsonb"), template_id: templateId },
  });
  rows.campaigns = [campaign("CMP1", ID.campaign.c1, "T1", ID.template.sms), campaign("CMPX", ID.campaign.cX, "T2", ID.template.x)];
  // A number that wrote to us and has no account (an unknown sender, held for seven days), a queued send and an unprocessed event, each with one in the other college.
  const conversation = (label: string, id: string, tenant: TenantKey, n: number): Row => ({
    label, id, tenant,
    cols: {
      id, tenant_id: t(tenant), channel: "whatsapp", phone_bidx: `fixture-bidx-${n}`, phone_masked: `98xxxxxx5${n}`, phone_enc: raw("decode('0506', 'hex')"),
      first_inbound_at: raw("now()"), last_inbound_at: raw("now()"), hold_until: raw("now() + interval '7 days'"),
    },
  });
  rows.conversations = [conversation("CV1", ID.conversation.c1, "T1", 1), conversation("CVX", ID.conversation.x, "T2", 2)];
  const send = (label: string, id: string, tenant: TenantKey, leadKey: LeadKey, templateId: string, n: number): Row => ({
    label, id, tenant,
    cols: {
      id, tenant_id: t(tenant), lead_id: ID.lead[leadKey], channel: "whatsapp", template_id: templateId, var_count: 1, purpose: "counselling_contact", dest_bidx: `fixture-dest-${n}`,
    },
  });
  rows.message_sends = [send("MS1", ID.send.s1, "T1", "L1", ID.template.wa, 1), send("MSX", ID.send.x, "T2", "LX", ID.template.x, 2)];
  const event = (label: string, id: string, tenant: TenantKey, n: number): Row => ({
    label, id, tenant, cols: { id, tenant_id: t(tenant), provider: "whatsapp", event_id: `fixture-event-${n}`, kind: "message", payload_enc: raw("decode('0708', 'hex')") },
  });
  rows.inbound_events = [event("EV1", ID.event.e1, "T1", 1), event("EVX", ID.event.x, "T2", 2)];
  // R1-M12: a request by the applicant on L1 and one by the parent on L4, one in the other college; the retention rules, one college
  // with a period set and one blank; a queued notice in each college.
  const request = (label: string, id: string, tenant: TenantKey, lead: LeadKey, ref: string, requester: string): Row => ({
    label, id, tenant,
    cols: {
      id, tenant_id: t(tenant), kind: "access", lead_id: ID.lead[lead], enquiry_ref: ref, requester_id: requester, raised_by: "portal", verification_method: "portal_session",
      due_at: raw("now() + interval '90 days'"),
    },
  });
  rows.privacy_requests = [
    request("r1", ID.request.r1, "T1", "L1", "NA-27-RQ0001", ID.holder.APL),
    request("r2", ID.request.r2, "T1", "L4", "NA-27-RQ0002", ID.holder.GRD),
    request("rX", ID.request.rX, "T2", "LX", "NA-27-RQ0003", ID.holder.HOLDER_X),
  ];
  rows.retention_policies = [
    { label: "rp1", id: ID.retention.rp1, tenant: "T1", cols: { id: ID.retention.rp1, tenant_id: t("T1"), rule_key: "non_converted_lead", period_days: 730 } },
    { label: "rp2", id: ID.retention.rp2, tenant: "T1", cols: { id: ID.retention.rp2, tenant_id: t("T1"), rule_key: "rejected_application" } },
    { label: "rpX", id: ID.retention.rpX, tenant: "T2", cols: { id: ID.retention.rpX, tenant_id: t("T2"), rule_key: "non_converted_lead" } },
  ];
  const notice = (label: string, id: string, tenant: TenantKey, lead: LeadKey, ref: string): Row => ({
    label, id, tenant, cols: { id, tenant_id: t(tenant), lead_id: ID.lead[lead], enquiry_ref: ref, erase_on: raw("current_date + 2"), queued_at: raw("now()") },
  });
  rows.privacy_notices = [
    notice("pn1", ID.privNotice.pn1, "T1", "L1", "NA-27-RQ0001"),
    notice("pnX", ID.privNotice.pnX, "T2", "LX", "NA-27-RQ0003"),
  ];
  // R1-M13: one signed agreement and one incident per college, the incident with one notice to the college and one affected profile.
  const agreement = (label: string, id: string, tenant: TenantKey): Row => ({
    label, id, tenant,
    cols: { id, tenant_id: t(tenant), version: "v1", signed_on: raw("current_date"), college_signatory: "College Signatory", processor_signatory: "Processor Signatory", breach_notice_hours: 2, file_key: "filed/agreement-v1" },
  });
  rows.processing_agreements = [agreement("a1", ID.agreement.a1, "T1"), agreement("aX", ID.agreement.aX, "T2")];
  const breach = (label: string, id: string, tenant: TenantKey, ref: string): Row => ({
    label, id, tenant,
    cols: { id, tenant_id: t(tenant), reference: ref, noticed_at: raw("now()"), nature: "Fixture incident", data_classes: raw("array['contact']::text[]"), affected_count: 1, minors_affected: 0 },
  });
  rows.breach_register = [breach("b1", ID.breach.b1, "T1", "BR-27-0001"), breach("bX", ID.breach.bX, "T2", "BR-27-0002")];
  const note = (label: string, id: string, tenant: TenantKey, breachId: string): Row => ({
    label, id, tenant, cols: { id, tenant_id: t(tenant), breach_id: breachId, recipient: "college", sent_at: raw("now()"), via: "email" },
  });
  rows.breach_notifications = [note("n1", ID.breachNote.n1, "T1", ID.breach.b1), note("nX", ID.breachNote.nX, "T2", ID.breach.bX)];
  const affected = (label: string, id: string, tenant: TenantKey, breachId: string, lead: LeadKey): Row => ({
    label, id, tenant, cols: { id, tenant_id: t(tenant), breach_id: breachId, lead_id: ID.lead[lead] },
  });
  rows.breach_affected = [affected("a1", ID.breachAffected.a1, "T1", ID.breach.b1, "L1"), affected("aX", ID.breachAffected.aX, "T2", ID.breach.bX, "LX")];
  r2Rows(rows, t);
  return rows;
}

// R2-M1. A1: L1, P1, under scrutiny (the applicant's own). A3: L3, P2, under scrutiny. A4: L4 (a child), P1 then P2, submitted.
// L2 has no application, so only a role that reads the lead itself reads L2's applicant rows. AX is the other college's.
function r2Rows(rows: Record<string, Row[]>, t: (k: TenantKey) => string): void {
  const row = (label: string, id: string, tenant: TenantKey, cols: Record<string, Val>): Row => ({ label, id, tenant, cols: { id, tenant_id: t(tenant), ...cols } });
  const byLead = (lead: LeadKey, cols: Record<string, Val>): Row => {
    const tenant = LEADS.find((l) => l.key === lead)?.tenant ?? "T1";
    return { label: lead, id: ID.lead[lead], tenant, cols: { lead_id: ID.lead[lead], tenant_id: t(tenant), ...cols } };
  };
  const bytes = raw("decode('0102', 'hex')");
  rows.fee_schedules = [row("F1", ID.feeSchedule.f1, "T1", { name: "2027-28" }), row("FX", ID.feeSchedule.fX, "T2", { name: "2027-28" })];
  rows.fee_items = [
    row("FI1", ID.feeItem.fi1, "T1", { fee_schedule_id: ID.feeSchedule.f1, kind: "application_fee", amount_paise: 100000 }),
    row("FIX", ID.feeItem.fiX, "T2", { fee_schedule_id: ID.feeSchedule.fX, kind: "application_fee", amount_paise: 100000 }),
  ];
  rows.refund_policies = [row("RP1", ID.refundPolicy.rp1, "T1", { academic_year: "2027-28" }), row("RPX", ID.refundPolicy.rpX, "T2", { academic_year: "2027-28" })];
  const cell = (label: string, id: string, tenant: TenantKey, programme: string, category: string) =>
    row(label, id, tenant, { programme_id: programme, intake_id: tenant === "T1" ? ID.intake1 : ID.intakeX, category, sanctioned: 10 });
  rows.seat_matrix = [cell("SM1", ID.seatCell.sm1, "T1", ID.p1, "gen"), cell("SM2", ID.seatCell.sm2, "T1", ID.p2, "sc"), cell("SMX", ID.seatCell.smX, "T2", ID.pX, "gen")];
  const people: LeadKey[] = ["L1", "L2", "L3", "L4", "L6", "LX"];
  rows.applicants = people.map((l) => byLead(l, { legal_name: `Legal ${l}` }));
  rows.applicant_sensitive = people.map((l) => byLead(l, { category: "sc", religion: "fixture-religion", family_income_enc: bytes, passport_no_enc: bytes }));
  const guardian = (label: string, id: string, lead: LeadKey) =>
    row(label, id, LEADS.find((l) => l.key === lead)?.tenant ?? "T1", { lead_id: ID.lead[lead], relation: "father", name: "Fixture Father", annual_income_enc: bytes });
  rows.guardians = [guardian("G1", ID.guardian.g1, "L1"), guardian("G2", ID.guardian.g2, "L2"), guardian("G3", ID.guardian.g3, "L3"), guardian("G4", ID.guardian.g4, "L4"), guardian("GX", ID.guardian.gX, "LX")];
  const marks = (label: string, id: string, lead: LeadKey) => row(label, id, LEADS.find((l) => l.key === lead)?.tenant ?? "T1", { lead_id: ID.lead[lead], kind: "class_12", board: "CBSE", percentage: 91 });
  rows.academic_records = [marks("AR1", ID.academic.ar1, "L1"), marks("AR2", ID.academic.ar2, "L2"), marks("AR3", ID.academic.ar3, "L3"), marks("AR4", ID.academic.ar4, "L4"), marks("ARX", ID.academic.arX, "LX")];
  const application = (label: string, id: string, lead: LeadKey, programmes: string[], status: string) => {
    const tenant = LEADS.find((l) => l.key === lead)?.tenant ?? "T1";
    return row(label, id, tenant, { lead_id: ID.lead[lead], intake_id: tenant === "T1" ? ID.intake1 : ID.intakeX, programme_ids: arr(programmes), status });
  };
  rows.applications = [
    application("A1", ID.application.a1, "L1", [ID.p1], "under_scrutiny"),
    application("A3", ID.application.a3, "L3", [ID.p2], "under_scrutiny"),
    application("A4", ID.application.a4, "L4", [ID.p1, ID.p2], "submitted"),
    application("AX", ID.application.aX, "LX", [ID.pX], "submitted"),
  ];
  rows.abandoned_drafts = [{ label: "A1", id: ID.application.a1, tenant: "T1", cols: { application_id: ID.application.a1, tenant_id: t("T1"), lead_id: ID.lead.L1, abandoned_at: raw("now()") } }];
  const history = (label: string, id: string, tenant: TenantKey, app: string) => row(label, id, tenant, { application_id: app, to_status: "submitted" });
  rows.application_status_history = [
    history("H1", ID.history.h1, "T1", ID.application.a1), history("H3", ID.history.h3, "T1", ID.application.a3),
    history("H4", ID.history.h4, "T1", ID.application.a4), history("HX", ID.history.hX, "T2", ID.application.aX),
  ];
  const document = (label: string, id: string, tenant: TenantKey, app: string, type: string) => row(label, id, tenant, { application_id: app, doc_type: type, s3_key: `fixture/${label}` });
  rows.documents = [
    document("D1", ID.document.d1, "T1", ID.application.a1, "class_10"), document("D1C", ID.document.d1c, "T1", ID.application.a1, "category_certificate"),
    document("D3", ID.document.d3, "T1", ID.application.a3, "class_12"), document("D4I", ID.document.d4i, "T1", ID.application.a4, "income_certificate"),
    document("DX", ID.document.dX, "T2", ID.application.aX, "class_10"),
    document("D1O", ID.document.d1o, "T1", ID.application.a1, "oci_card"),
  ];
  // R2-M5: what the applicant is asked for, one beside each file above: the sensitive ones ask for the sensitive grant too.
  const asked = (label: string, id: string, tenant: TenantKey, app: string, type: string) => row(label, id, tenant, { application_id: app, doc_type: type, reason_code: "missing" });
  rows.deficiencies = [
    asked("Q1", ID.deficiency.q1, "T1", ID.application.a1, "class_10"), asked("Q1C", ID.deficiency.q1c, "T1", ID.application.a1, "category_certificate"),
    asked("Q3", ID.deficiency.q3, "T1", ID.application.a3, "class_12"), asked("Q4I", ID.deficiency.q4i, "T1", ID.application.a4, "income_certificate"),
    asked("QX", ID.deficiency.qX, "T2", ID.application.aX, "class_10"),
    asked("Q1O", ID.deficiency.q1o, "T1", ID.application.a1, "oci_card"),
  ];
  const offer = (label: string, id: string, tenant: TenantKey, app: string, programme: string) => row(label, id, tenant, { application_id: app, programme_id: programme, category_seat: "sc" });
  rows.offers = [
    offer("O1", ID.offer.o1, "T1", ID.application.a1, ID.p1), offer("O3", ID.offer.o3, "T1", ID.application.a3, ID.p2),
    offer("O4", ID.offer.o4, "T1", ID.application.a4, ID.p2), offer("OX", ID.offer.oX, "T2", ID.application.aX, ID.pX),
  ];
  const payment = (label: string, id: string, tenant: TenantKey, app: string) => row(label, id, tenant, { application_id: app, payer: "applicant", purpose: "application_fee", amount_paise: 100000 });
  rows.payments = [
    payment("P1", ID.payment.p1, "T1", ID.application.a1), payment("P3", ID.payment.p3, "T1", ID.application.a3),
    payment("P4", ID.payment.p4, "T1", ID.application.a4), payment("PX", ID.payment.pX, "T2", ID.application.aX),
  ];
  const refund = (label: string, id: string, tenant: TenantKey, app: string, paymentId: string) => row(label, id, tenant, { application_id: app, payment_id: paymentId, reason: "fixture", amount_paise: 100 });
  rows.refunds = [
    refund("R1", ID.refund.r1, "T1", ID.application.a1, ID.payment.p1), refund("R3", ID.refund.r3, "T1", ID.application.a3, ID.payment.p3),
    refund("RX", ID.refund.rX, "T2", ID.application.aX, ID.payment.pX),
  ];
  // R2-M8: the rules a list points at, one score file, and a score beside an application of each programme.
  const meritRule = (label: string, id: string, tenant: TenantKey, programme: string) =>
    row(label, id, tenant, { programme_id: programme, intake_id: tenant === "T1" ? ID.intake1 : ID.intakeX, version: 1, rules: raw(`'{}'::jsonb`) });
  rows.merit_rules = [meritRule("MR1", ID.meritRule.r1, "T1", ID.p1), meritRule("MR2", ID.meritRule.r2, "T1", ID.p2), meritRule("MRX", ID.meritRule.rX, "T2", ID.pX)];
  const scoreImport = (label: string, id: string, tenant: TenantKey, programme: string) =>
    row(label, id, tenant, { intake_id: tenant === "T1" ? ID.intake1 : ID.intakeX, programme_ids: arr([programme]), label: "Fixture test", sha256: raw("repeat('0', 64)"), heading: "Score", rows_total: 1, matched: 1 });
  rows.score_imports = [scoreImport("SI1", ID.scoreImport.i1, "T1", ID.p1), scoreImport("SIX", ID.scoreImport.iX, "T2", ID.pX)];
  const entrance = (label: string, id: string, tenant: TenantKey, app: string, programme: string) =>
    row(label, id, tenant, { application_id: app, programme_id: programme, score: 612, import_id: tenant === "T1" ? ID.scoreImport.i1 : ID.scoreImport.iX });
  rows.entrance_scores = [
    entrance("ES1", ID.entranceScore.s1, "T1", ID.application.a1, ID.p1), entrance("ES3", ID.entranceScore.s3, "T1", ID.application.a3, ID.p2),
    entrance("ESX", ID.entranceScore.sX, "T2", ID.application.aX, ID.pX),
  ];
  const meritList = (label: string, id: string, tenant: TenantKey, programme: string) =>
    row(label, id, tenant, { programme_id: programme, intake_id: tenant === "T1" ? ID.intake1 : ID.intakeX, round: 1, category: "gen" });
  rows.merit_lists = [meritList("ML1", ID.meritList.ml1, "T1", ID.p1), meritList("ML2", ID.meritList.ml2, "T1", ID.p2), meritList("MLX", ID.meritList.mlX, "T2", ID.pX)];
  const entry = (label: string, id: string, tenant: TenantKey, list: string, app: string) => row(label, id, tenant, { merit_list_id: list, application_id: app, rank_overall: 1, rank_category: 1, score: 91 });
  rows.merit_list_entries = [
    entry("E1", ID.meritEntry.e1, "T1", ID.meritList.ml1, ID.application.a1), entry("E3", ID.meritEntry.e3, "T1", ID.meritList.ml2, ID.application.a3),
    entry("EX", ID.meritEntry.eX, "T2", ID.meritList.mlX, ID.application.aX),
  ];
  const waiting = (label: string, id: string, tenant: TenantKey, programme: string, app: string) =>
    row(label, id, tenant, { programme_id: programme, intake_id: tenant === "T1" ? ID.intake1 : ID.intakeX, round: 1, category: "gen", application_id: app, position: 1 });
  rows.waitlist_entries = [
    waiting("W1", ID.waitlist.w1, "T1", ID.p1, ID.application.a1), waiting("W3", ID.waitlist.w3, "T1", ID.p2, ID.application.a3),
    waiting("WX", ID.waitlist.wX, "T2", ID.pX, ID.application.aX),
  ];
  const seat = (label: string, id: string, tenant: TenantKey, matrixCell: string, app: string, lead: LeadKey, status: string) =>
    row(label, id, tenant, { seat_matrix_id: matrixCell, application_id: app, lead_id: ID.lead[lead], intake_id: tenant === "T1" ? ID.intake1 : ID.intakeX, status });
  rows.seat_allocations = [
    seat("SA3", ID.seatAllocation.sa3, "T1", ID.seatCell.sm2, ID.application.a3, "L3", "held"),
    seat("SA4", ID.seatAllocation.sa4, "T1", ID.seatCell.sm1, ID.application.a4, "L4", "allocated"),
    seat("SAX", ID.seatAllocation.saX, "T2", ID.seatCell.smX, ID.application.aX, "LX", "held"),
  ];
  rows.erp_handovers = [row("EH1", ID.handoverBatch.eh1, "T1", { batch_id: "B1" }), row("EHX", ID.handoverBatch.ehX, "T2", { batch_id: "B1" })];
  rows.file_deletions = [row("FD1", ID.fileDeletion.fd1, "T1", { s3_key: "quarantine/FD1" }), row("FDX", ID.fileDeletion.fdX, "T2", { s3_key: "quarantine/FDX" })];
  const emptyForm = raw(`'{"sections":[]}'::jsonb`);
  rows.application_forms = [row("AF1", ID.applicationForm.af1, "T1", { programme_id: ID.p1, definition: emptyForm }), row("AFX", ID.applicationForm.afX, "T2", { programme_id: ID.pX, definition: emptyForm })];
  rows.payment_checks = [row("PC1", ID.paymentCheck.c1, "T1", { day: "2027-03-01" }), row("PCX", ID.paymentCheck.cX, "T2", { day: "2027-03-01" })];
  rows.payment_gaps = [row("PG1", ID.paymentGap.g1, "T1", { kind: "unknown_payment", gateway_payment_id: "pay_fixture_1" }), row("PGX", ID.paymentGap.gX, "T2", { kind: "unknown_payment", gateway_payment_id: "pay_fixture_x" })];
}

export const INSERT_ORDER = ["tenants", "campuses", "sub_processors", "departments", "programmes", "intakes", "teams", "staff_users", "memberships", "membership_grants", "account_holders", "leads", "lead_contact", "lead_sensitive", "account_profile_links", "consent_notices", "consents", "privacy_requests", "retention_policies", "privacy_notices", "processing_agreements", "breach_register", "breach_notifications", "breach_affected", "stages", "assignment_rules", "interactions", "tasks", "saved_views", "parent_starts", "handover_cases", "handover_notices", "consent_supersessions", "templates", "campaigns", "conversations", "message_sends", "inbound_events", "import_runs", "nba_rule_sets", "nba_dismissals", "push_subscriptions", "fee_schedules", "fee_items", "refund_policies", "seat_matrix", "applicants", "applicant_sensitive", "guardians", "academic_records", "applications", "application_status_history", "abandoned_drafts", "documents", "deficiencies", "offers", "payments", "refunds", "merit_rules", "score_imports", "entrance_scores", "merit_lists", "merit_list_entries", "waitlist_entries", "seat_allocations", "erp_handovers", "application_forms", "file_deletions", "payment_checks", "payment_gaps"];

const lit = (v: Val): string => {
  if (v === null) return "null";
  if (typeof v === "object") return v.raw;
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  return `'${v.replace(/'/g, "''")}'`;
};

// Names for every fixture id, so a failing assertion prints L1,L4 instead of two uuids.
export function namedIds(): [string, string][] {
  const out: [string, string][] = [];
  for (const rs of Object.values(fixtureRows())) for (const r of rs) out.push([r.id, r.label]);
  // lead_contact, lead_sensitive, applicants and applicant_sensitive reuse the lead id, which already carries the label.
  const seen = new Set<string>();
  return out.filter(([id]) => (seen.has(id) ? false : (seen.add(id), true)));
}

// The SQL that builds the fixture. It runs as the migration role (which bypasses RLS) and is
// safe to run twice against an empty database only once; the matrix wraps it in a transaction.
export function fixtureSql(): string {
  const lines: string[] = [];
  const authUsers: [string, string][] = [
    ...(Object.entries(ID.staff) as [string, string][]).map(([k, id]): [string, string] => [id, k.toLowerCase()]),
    ...(Object.entries(ID.holder) as [string, string][]).map(([k, id]): [string, string] => [id, k.toLowerCase()]),
  ];
  lines.push("insert into auth.users (id, email) values");
  lines.push(authUsers.map(([id, name]) => `  ('${id}', '${name}@matrix.invalid')`).join(",\n") + ";");
  lines.push("");
  const rows = fixtureRows();
  for (const table of INSERT_ORDER) {
    const rs = rows[table] as Row[];
    const columns = [...new Set(rs.flatMap((r) => Object.keys(r.cols)))];
    lines.push(`insert into app.${table} (${columns.join(", ")}) values`);
    // A column a row does not name takes the column default, so rows of one table can differ.
    lines.push(rs.map((r) => `  (${columns.map((c) => (c in r.cols ? lit(r.cols[c] as Val) : "default")).join(", ")})`).join(",\n") + ";");
    lines.push("");
    if (table === "tenants") {
      // The parent path is open in the matrix world, so the parent links of the fixture are allowed (R1-M7).
      lines.push(`insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '${TENANT.T1}', 'matrix-fixture') on conflict (singleton) do update set tenant_id = excluded.tenant_id, parent_path_signoff_ref = excluded.parent_path_signoff_ref;`, "");
    }
  }
  return lines.join("\n");
}
