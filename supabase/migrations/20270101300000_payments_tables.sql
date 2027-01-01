-- R2-M6: the data of payments and reconciliation (blueprint 7.17a, 7.19, 7.34, C-11). Money is whole paise. Nothing of a card and none of the
-- payer's contact has a column here (no_card_columns.test.sql keeps it so). The functions that write follow in 20270101300200 (T1) and T2's files.

-- ---- the switches ---------------------------------------------------------------------------------------------------------
-- payments_ready_ref   online payment is off until this is set by hand in the database (the pattern of handover_notices_ref).
-- fee_gst_percent      GST, off while null. When on, the fee includes the tax and the receipt says how much of it is tax. It needs the
-- fee_gstin            college's number. None of the three has a screen or an api function.
alter table app.settings
  add column payments_ready_ref text,
  add column fee_gst_percent numeric(4, 2),
  add column fee_gstin text,
  add constraint settings_payments_ready_ref check (payments_ready_ref is null or (btrim(payments_ready_ref) <> '' and length(payments_ready_ref) <= 200)),
  add constraint settings_fee_gst_percent check (fee_gst_percent is null or (fee_gst_percent > 0 and fee_gst_percent <= 28)),
  add constraint settings_fee_gstin check (fee_gstin is null or fee_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'),
  add constraint settings_fee_gst_number check (fee_gst_percent is null or fee_gstin is not null);

-- ---- a payment ------------------------------------------------------------------------------------------------------------
alter table app.payments drop constraint payments_method_check;
alter table app.payments
  add column channel text not null default 'online' check (channel in ('online', 'office')),
  -- What the office writes down. Only an office row has any of these.
  add column reference text check (length(reference) <= 100),
  add column bank text check (length(bank) <= 100),
  add column received_on date,
  add column note text check (length(note) <= 300),
  add column recorded_by uuid,
  add column recorded_at timestamptz,
  add column checked_by uuid,
  add column checked_at timestamptz,
  add column check_note text check (length(check_note) <= 300),
  -- Given at the first capture and never changed; the GST figures are copied then too, so an old receipt never changes.
  add column receipt_number text unique,
  add column gst_percent numeric(4, 2),
  add column gstin text,
  add column settled_at timestamptz,
  add column settlement_id text,
  add constraint payments_method_check check (method in ('upi', 'card', 'netbanking', 'wallet', 'emi', 'paylater', 'other', 'dd', 'bank_transfer', 'waiver')),
  add constraint payments_waiver check (method is distinct from 'waiver' or (channel = 'office' and amount_paise = 0 and note is not null)),
  add constraint payments_office_paid check (channel <> 'office' or method is not distinct from 'waiver' or (amount_paise > 0 and reference is not null)),
  add constraint payments_office_checked check (not (channel = 'office' and status = 'captured') or (checked_by is not null and recorded_by is not null and checked_by <> recorded_by)),
  add constraint payments_online_no_office_facts check (channel <> 'online' or num_nonnulls(reference, bank, received_on, note, recorded_by, recorded_at, checked_by, checked_at, check_note) = 0);

-- One captured row and one office payment waiting for each fee; a live reference is used once (a DD number once for each bank).
create unique index payments_one_captured on app.payments (application_id, purpose) where status = 'captured';
create unique index payments_one_office_waiting on app.payments (application_id, purpose) where channel = 'office' and status = 'created';
create unique index payments_transfer_reference on app.payments (tenant_id, upper(replace(reference, ' ', ''))) where method = 'bank_transfer' and status <> 'failed';
create unique index payments_dd_reference on app.payments (tenant_id, upper(replace(coalesce(bank, ''), ' ', '')), upper(replace(reference, ' ', ''))) where method = 'dd' and status <> 'failed';
create index payments_order_idx on app.payments (razorpay_order_id) where razorpay_order_id is not null;

-- Numbers of the receipts: NA-R, the India year, six digits.
create sequence app.receipt_number_seq;
alter sequence app.receipt_number_seq owner to app_owner;
revoke all on sequence app.receipt_number_seq from public, anon, authenticated, service_role;

-- ---- a refund -------------------------------------------------------------------------------------------------------------
-- "requested" is for R2-M7's refunds by policy: the refund pass never touches it.
alter table app.refunds
  add column status text not null default 'requested' check (status in ('requested', 'queued', 'sent', 'processed', 'failed')),
  add column gateway_refund_id text unique,
  add column attempts integer not null default 0,
  add column next_attempt_at timestamptz,
  add column last_error text check (last_error is null or last_error ~ '^[a-z0-9_]{1,40}$'),
  add column processed_at timestamptz;
create unique index refunds_one_duplicate on app.refunds (payment_id) where reason = 'duplicate_capture';
create index refunds_due_idx on app.refunds (next_attempt_at) where status in ('queued', 'sent');

-- ---- the gateway's news ---------------------------------------------------------------------------------------------------
-- A gateway event keeps the event's id and the payment's id and nothing else: the raw body can hold part of a card and the payer's
-- contact. The payment's id is cleared when the event is finished, so a purge has nothing to find.
alter table app.inbound_events
  drop constraint inbound_events_provider_check,
  drop constraint inbound_events_kind_check,
  add constraint inbound_events_provider_check check (provider in ('whatsapp', 'sms', 'email', 'razorpay')),
  add constraint inbound_events_kind_check check (kind in ('message', 'status', 'payment')),
  add column subject_ref text check (length(subject_ref) between 1 and 100),
  add column next_attempt_at timestamptz,
  add constraint inbound_events_razorpay_no_body check (provider <> 'razorpay' or octet_length(payload_enc) = 0);

-- ---- the nightly check ----------------------------------------------------------------------------------------------------
create table app.payment_checks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  day date not null,
  window_from timestamptz,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text check (status in ('done', 'failed')),
  gateway_count integer not null default 0,
  gateway_paise bigint not null default 0,
  our_count integer not null default 0,
  our_paise bigint not null default 0,
  recovered integer not null default 0,
  gaps integer not null default 0,
  last_error text check (last_error is null or last_error ~ '^[a-z0-9_]{1,40}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (tenant_id, day)
);

-- What does not agree between the gateway's record and ours. A gap that only names a gateway payment id holds nothing about a person.
create table app.payment_gaps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  check_id uuid references app.payment_checks (id) on delete set null,
  kind text not null check (kind in ('unknown_payment', 'wrong_amount', 'not_recorded', 'not_at_gateway', 'refund_unknown', 'refund_late',
    'refund_failed', 'not_marked_paid', 'wrong_settlement', 'check_failed')),
  gateway_payment_id text,
  payment_id uuid references app.payments (id) on delete cascade,
  refund_id uuid references app.refunds (id) on delete cascade,
  gateway_paise bigint,
  our_paise bigint,
  found_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid,
  closed_how text check (closed_how in ('matched', 'note')),
  close_note text check (length(close_note) between 3 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create unique index payment_gaps_one_open on app.payment_gaps (tenant_id, kind, coalesce(payment_id::text, gateway_payment_id, '')) where closed_at is null;
create index payment_gaps_payment_idx on app.payment_gaps (payment_id) where payment_id is not null;
create index payment_gaps_refund_idx on app.payment_gaps (refund_id) where refund_id is not null;

-- Who reads them: those who see every payment. No write rule: the functions write.
do $$
declare
  t text;
begin
  foreach t in array array['payment_checks', 'payment_gaps']
  loop
    execute format('alter table app.%I owner to app_owner', t);
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
    execute format('create policy %I on app.%I for select using (tenant_id = (select app.tenant_id()) and (select app.mfa_ok()) and (select app.can_wide(''payment.view'')))', t || '_select', t);
    execute format('create trigger audit_write after insert or update or delete on app.%I for each row execute function app.audit_write(%L)', t, 'id');
    execute format('create trigger audit_truncate after truncate on app.%I for each statement execute function app.audit_truncate()', t);
    execute format('alter table app.%I enable always trigger audit_write', t);
    execute format('alter table app.%I enable always trigger audit_truncate', t);
  end loop;
end
$$;
