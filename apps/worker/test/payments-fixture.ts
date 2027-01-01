import { randomBytes, randomUUID } from "node:crypto";
import { ID } from "@newage/core/rbac";
import { TENANT } from "../../../packages/core/src/rbac/fixture";

// The rows the two payment integration tests stand on, as plain SQL so that they can be run and rolled back on a database of any kind: a
// programme, an intake with an application fee, and for each applicant a profile of their own with the application consent and a submitted
// application. The holders are users the sign-in service already knows. Nothing here publishes a notice.

export const FEE_PAISE = 50_000;

export type Applicant = { holderId: string; leadId: string; applicationId: string };

export type Setup = { sql: string; applicants: Applicant[]; programmeId: string; intakeId: string; scheduleId: string };

export function paymentsSetup(holderIds: string[]): Setup {
  const tenant = `'${TENANT.T1}'`;
  const programme = randomUUID();
  const schedule = randomUUID();
  const intake = randomUUID();
  const tag = randomBytes(3).toString("hex");
  // A consent is taken only under a notice that lists its purpose, and the fixture's notice has no application purpose. Publishing a newer one
  // would break other files (notice_changed), so a Hindi version 1 is added beside the fixture's English one, with that purpose.
  const notice = `(select id from app.consent_notices where tenant_id = ${tenant} and version = 1 and language = 'hi')`;
  const applicants = holderIds.map((holderId) => ({ holderId, leadId: randomUUID(), applicationId: randomUUID() }));
  const rows = applicants.map((a, i) => `
insert into app.account_holders (id, tenant_id, kind) values ('${a.holderId}', ${tenant}, 'self');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared) values ('${a.leadId}', ${tenant}, 'NA-27-P${tag}${i}', 'Pay', '2000-01-01');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver) values (${tenant}, '${a.holderId}', '${a.leadId}', 'self', true, true, true, true);
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  (${tenant}, '${a.leadId}', 'counselling_contact', now(), ${notice}, 'portal'),
  (${tenant}, '${a.leadId}', 'application_processing', now(), ${notice}, 'portal');
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
  values ('${a.applicationId}', ${tenant}, '${a.leadId}', '${intake}', array['${programme}']::uuid[], 'submitted', 'NA-A27-P${tag}${i}', now());`);
  const sql = `
update app.settings set payments_ready_ref = 'int-payments';
insert into app.consent_notices (tenant_id, version, language, body)
  select tenant_id, 1, 'hi', jsonb_set(body, '{purposes}', (body -> 'purposes') || '[{"purpose":"application_processing","label":"a","detail":"d","required":false}]'::jsonb)
  from app.consent_notices where id = '${ID.notice.n1}' on conflict (tenant_id, version, language) do nothing;
insert into app.programmes (id, tenant_id, name, level) values ('${programme}', ${tenant}, 'Payments ${tag}', 'UG');
insert into app.fee_schedules (id, tenant_id, name) values ('${schedule}', ${tenant}, 'Payments ${tag}');
insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise) values (${tenant}, '${schedule}', 'application_fee', ${FEE_PAISE});
insert into app.intakes (id, tenant_id, academic_year, opens_on, fee_schedule_id) values ('${intake}', ${tenant}, '${tag}', current_date - 1, '${schedule}');
${rows.join("")}
`;
  return { sql, applicants, programmeId: programme, intakeId: intake, scheduleId: schedule };
}

/** The night starts from nothing checked: the matrix fixture has a check dated in 2027, which would move the days due. */
export const FORGET_CHECKS = "delete from app.payment_gaps where kind = 'check_failed'; delete from app.payment_checks;";

// What the tests read back, as one line each.
export const paymentsOf = (applicationId: string): string =>
  `select coalesce(string_agg(status || ':' || (receipt_number is not null)::text, ',' order by status), '') from app.payments where application_id = '${applicationId}'`;
export const refundsOf = (applicationId: string): string =>
  `select coalesce(string_agg(r.status || ':' || r.amount_paise, ',' order by r.status), '') from app.refunds r where r.application_id = '${applicationId}' and r.reason = 'duplicate_capture'`;
export const applicationState = (applicationId: string): string =>
  `select a.status || ':' || (select count(*) from app.application_status_history h where h.application_id = a.id and h.to_status = 'fee_paid' and h.reason = 'application_fee_paid') from app.applications a where a.id = '${applicationId}'`;
/** Counted by the events' own ids: a handled event no longer names its payment (app.finish_payment_event_impl clears it). */
export const storedEvents = (...eventIds: string[]): string =>
  `select count(*) from app.inbound_events where provider = 'razorpay' and event_id in (${eventIds.map((id) => `'${id}'`).join(", ")})`;
