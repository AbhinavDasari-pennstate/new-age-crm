-- R2-M6 T1: nothing of a card, a payer's address or the gateway's raw answer can be stored. No column of any table in schema app has a name
-- that could hold one, the patterns are shown to catch what they look for, the gateway's events have no body, and the money tables have
-- exactly the columns listed here, so a new one makes somebody think.
begin;
select plan(5);

create temp table banned (pattern text);
insert into banned values ('(^|_)card($|_)|card_?(no|num|id|holder|network|issuer|type|exp)|^card'), ('cvv|cvc'), ('(^|_)exp(iry)?_?(month|year)'),
  ('last_?(4|four)'), ('(^|_)vpa($|_)|(^|_)upi($|_)'), ('(^|_)pan($|_)'), ('(gateway|razorpay|provider)_?(response|payload|body|raw)|raw_?(response|payload|body)|(response|answer)_?(json|body|raw)');

create temp table examples (card_number text, card_id text, cardholder_name text, card_network text, cvv text, cvc_code text, exp_month int, expiry_year int,
  card_last4 text, last_four text, vpa text, upi_id text, pan_number text, gateway_response jsonb, raw_payload text, razorpay_body text, answer_json jsonb);
select is(
  (select string_agg(a.attname, ',' order by a.attname) from pg_attribute a
   where a.attrelid = 'examples'::regclass and a.attnum > 0 and not exists (select 1 from banned b where a.attname ~ b.pattern)),
  null, 'the patterns catch every example'
);
select is(
  (select string_agg(c.relname || '.' || a.attname, ',' order by 1) from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'app' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and exists (select 1 from banned b where a.attname ~ b.pattern)),
  null, 'no column of schema app could hold a card, a payer''s address or the gateway''s raw answer'
);
select throws_ok($$insert into app.inbound_events (tenant_id, provider, event_id, kind, payload_enc) values ('11111111-1111-4111-8111-000000000001', 'razorpay', 'e', 'payment', '\x01')$$,
  '23514', null, 'a gateway event holds no body');
select is(
  (select string_agg(a.attname, ',' order by a.attname) from pg_attribute a where a.attrelid = 'app.payments'::regclass and a.attnum > 0 and not a.attisdropped),
  'amount_paise,application_id,bank,captured_at,channel,check_note,checked_at,checked_by,created_at,created_by,gateway_event_ids,gst_percent,gstin,id,method,note,offer_id,payer,purpose,razorpay_order_id,razorpay_payment_id,receipt_number,received_on,recorded_at,recorded_by,reference,settled_at,settlement_id,status,tenant_id,updated_at,waived_paise',
  'the columns of a payment'
);
select is(
  (select string_agg(a.attname, ',' order by a.attname) from pg_attribute a where a.attrelid = 'app.refunds'::regclass and a.attnum > 0 and not a.attisdropped),
  'amount_paise,application_id,approved_by,attempts,created_at,created_by,gateway_refund_id,id,last_error,next_attempt_at,payment_id,policy_rule,processed_at,reason,requested_by,status,tenant_id,updated_at',
  'the columns of a refund'
);

select * from finish();
rollback;
