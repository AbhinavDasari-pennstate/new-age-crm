-- Fresh migrated test database only. Run as the pgTAP fixture owner.
-- Every audited insert still builds a field list and locks, reads and hashes the
-- chain head per row. Insert final states once, with all triggers and RLS intact.
begin;

create function pg_temp.staff(n int) returns uuid language sql immutable as $$
  select ('44444444-4444-4444-8444-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.lead_id(n int) returns uuid language sql immutable as $$
  select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'Pilot College');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level)
values ('33333333-3333-4333-8333-000000000001', app.tenant_id(), 'BSc Computing', 'UG');
insert into app.teams (id, tenant_id, name)
select ('22222222-2222-4222-8222-00000000000' || n)::uuid, app.tenant_id(), 'Team ' || n
from generate_series(1, 4) n;

create temp table people on commit drop as
select pg_temp.staff(base + n) as id, code, code || ' ' || n as name, t.id as team_id
from (values ('DIR',0,1), ('ADM',1,1), ('LDR',2,1), ('DPO',3,1),
             ('TL',4,4), ('CNS',8,25), ('TC',33,3)) r(code,base,qty)
cross join lateral generate_series(1, qty) n
left join app.teams t on code in ('TL','CNS','TC') and t.name = 'Team ' || (1 + (n - 1) % 4);

insert into auth.users (id, email) select id, id::text || '@pilot.invalid' from people;
insert into app.staff_users (id, tenant_id, name) select id, app.tenant_id(), name from people;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages, valid_from)
select app.tenant_id(), p.id, r.id, p.team_id,
       case when p.code = 'TC' then array['33333333-3333-4333-8333-000000000001']::uuid[] else '{}' end,
       case when p.code = 'TC' then array['new'] else '{}' end, now() - interval '180 days'
from people p join app.roles r using (code);

do $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role','authenticated','sub',pg_temp.staff(2),'aal','aal2')::text, true);
  set local role authenticated;
  if (api.seed_default_stages() ->> 'seeded') is distinct from 'true' then
    raise exception 'Could not seed pilot stages';
  end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);
end
$$;
update app.stages set target_days = 3 where kind = 'open';

-- 7919 is coprime to 50000. Shuffle ownership independently of age and stage.
-- The last 1000 slots have no owner. Lead 1 is in CNS 1, TL 1 and TC 1 scope.
create temp table pilot on commit drop as
with slots as (
  select n, (n - 1) * 7919 % 50000 as slot,
         now() - (120 + (n - 1) * 491 % 259080) * interval '1 minute' as born,
         case when n between 48001 and 48600 then n - 600 else n end as phone
  from generate_series(1, 50000) n
)
select n, pg_temp.lead_id(n) as id, (select app.tenant_id()) as tenant_id, born, phone,
       p.id as owner_id, p.team_id, (array['new','new','contacted','qualified','lost'])[1 + (n - 1) % 5] as stage,
       case when n <= 48000 and n % 6 = 1 then greatest(born + interval '1 hour', now() - (n % 10081) * interval '1 minute') end as last_inbound
from slots left join people p on p.id = pg_temp.staff(
  case when slot < 5000 then 9 when slot < 5050 then 10 when slot < 49000 then 11 + slot % 23 end);

-- 300 open phone matches and 300 already merged. Supply refs to avoid the allocator.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_bidx, phone_masked,
  owner_id, team_id, stage, sub_reason, interested_programme_ids, source, dob_declared, verified_at,
  created_at, last_activity_at, duplicate_of, merged_at, merged_by, erasure_state, restricted_at, frozen_at)
select id, tenant_id, 'NA-27-P' || lpad(n::text, 5, '0'),
       case when n % 37 = 1 then 'Asha' else 'Student ' || n end, 'Rao', 'ph-' || phone, '98xxxxxx' || right('0' || phone, 2),
       owner_id, team_id, stage, case stage when 'contacted' then 'interested' when 'lost' then 'fees' end,
       array['33333333-3333-4333-8333-000000000001']::uuid[], 'website',
       case when n > 49800 then current_date - 6000 else date '2001-01-01' end,
       case when n % 7 <> 0 then born end, born, coalesce(last_inbound, born + interval '30 minutes'),
       case when n between 48301 and 48600 then pg_temp.lead_id(phone) end,
       case when n between 48301 and 48600 then now() end,
       case when n between 48301 and 48600 then pg_temp.staff(1) end,
       case when n > 49600 then 'restricted' else 'none' end,
       case when n between 49601 and 49800 then now() end, case when n > 49800 then now() end
from pilot;

-- Same inert bytea as leads_scope.test.sql. No real contact or encryption key.
insert into app.lead_contact (lead_id, tenant_id, phone_enc)
select id, tenant_id, decode('a1b2c3d4e5f60718', 'hex') from pilot;
insert into app.consent_notices (id, tenant_id, version, language, published_at, body)
values ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', app.tenant_id(), 1, 'en', now() - interval '180 days',
  '{"title":"Pilot","intro":"Enquiry","withdrawal":"Withdraw","fields":[{"key":"name","label":"Name"}],
    "purposes":[{"purpose":"counselling_contact","label":"Contact","detail":"Counselling","required":true}]}');
-- Both consent triggers look up the lead per row and check the notice before audit.
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
select tenant_id, id, 'counselling_contact', born, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry' from pilot;

insert into app.interactions (tenant_id, lead_id, kind, actor_kind, occurred_at)
select tenant_id, id, 'created', 'system', born from pilot;
insert into app.interactions (tenant_id, lead_id, kind, actor_id, direction, detail, occurred_at)
select tenant_id, id, k, coalesce(owner_id, pg_temp.staff(1)),
       case when k = 'call' then 'outbound' end,
       case when k = 'stage_change' then jsonb_build_object('from','new','to',stage) else '{}' end,
       born + case when k = 'call' then interval '10 minutes' else interval '30 minutes' end
from pilot cross join (values ('call'), ('stage_change')) v(k) where stage <> 'new';

-- Give managers some personal work too, without moving ownership away from CNS.
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id, created_at)
select tenant_id, id, greatest(born + interval '40 minutes', now() + (n % 337 - 168) * interval '1 hour'),
       case when n % 41 = 0 then pg_temp.staff(1) when n % 43 = 0 then pg_temp.staff(2)
            when n % 13 = 0 and team_id = '22222222-2222-4222-8222-000000000001' then pg_temp.staff(5)
            else owner_id end, born
from pilot where owner_id is not null and stage <> 'lost' order by n limit 20000;

-- The chain trigger stamps id, at and both hashes, including on these synthetic events.
insert into app.audit_log (tenant_id, actor_kind, actor_id, action, table_name, row_id, fields, reason, detail)
select tenant_id, 'user', coalesce(owner_id, pg_temp.staff(1)),
       case when n % 2 = 0 then 'reveal' else 'access_denied' end, 'lead_contact', id::text,
       case when n % 2 = 0 then array['phone'] else '{}' end, case when n % 2 = 0 then 'Call back' end,
       case when n % 2 = 0 then '{}'::jsonb else '{"kind":"reveal","code":"not_permitted"}' end
from pilot where n <= 2000;

insert into app.conversations (tenant_id, channel, phone_bidx, phone_masked, phone_enc,
  selected_lead_id, assigned_to, first_inbound_at, last_inbound_at, unread_count)
select l.tenant_id, 'whatsapp', l.phone_bidx, l.phone_masked, decode('c001','hex'),
       l.id, l.owner_id, p.last_inbound - interval '20 minutes', p.last_inbound, case when (p.n / 6) % 3 = 0 then 1 else 0 end
from pilot p join app.leads l using (id) where p.last_inbound is not null;

-- Messages are timeline interactions. The two replies per thread are already sent.
insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc,
  delivery_status, actor_id, actor_kind, occurred_at)
select tenant_id, selected_lead_id, id, channel, case when j in (1,3) then 'outbound' else 'inbound' end,
       decode('0b01','hex'), case when j in (1,3) then 'delivered' end,
       case when j in (1,3) then coalesce(assigned_to, pg_temp.staff(1)) end,
       case when j in (1,3) then 'staff' else 'system' end, first_inbound_at + j * interval '5 minutes'
from app.conversations cross join generate_series(0,4) j;
insert into app.message_sends (tenant_id, lead_id, conversation_id, channel, free_text_enc, purpose,
  dest_bidx, status, scheduled_at, sent_at, interaction_id, queued_by)
select i.tenant_id, i.lead_id, c.id, c.channel, i.body_enc, 'service_reply', c.phone_bidx,
       'sent', i.occurred_at, i.occurred_at, i.id, i.actor_id
from app.interactions i join app.conversations c on c.id = i.conversation_id where i.direction = 'outbound';

analyze app.leads, app.interactions, app.stages;
do $$
declare snapshot jsonb;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  snapshot := api.svc_refresh_overview();
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if (snapshot ->> 'rows')::int is distinct from 49300 then
    raise exception 'Unexpected overview size: %', snapshot;
  end if;
end
$$;
commit;
analyze;
