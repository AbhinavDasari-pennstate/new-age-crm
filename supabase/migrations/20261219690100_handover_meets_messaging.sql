-- R1-M7 meets R1-M10: the send guard and a consent the handover at 18 retired.
--
-- The guard (app.send_block_reason, R1-M10) is the one decision every send reads: the staff queue, the cancel step and the check just
-- before a send leaves. It was written before the turning-18 handover, so one case passed that must not: the parent's consent after the
-- handover. The ledger is append only, so the parent's consents stay in it, each with a row in app.consent_supersessions. A retired
-- consent is no consent: the parent's word is not the adult's. Until the adult gives their own (a newer row, bound to their own
-- contact) the reason is no_opt_in. Without this, a student who proved the same number as the parent would be messaged on the
-- parent's consent. (A profile held under 18 needs nothing here: the hold sets erasure_state, which the guard already refuses.)
-- The function is R1-M10's, with that one condition added.

create or replace function app.send_block_reason(p_lead_id uuid, p_template_id uuid, p_now timestamptz default now())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t app.templates;
  l app.leads;
  c app.consents;
  v_bidx text;
  v_given_for text;
begin
  select * into t from app.templates x where x.id = p_template_id and x.tenant_id = app.tenant_id();
  if not found or not t.active then
    return 'template_unavailable';
  end if;
  select * into l from app.leads x where x.id = p_lead_id and x.tenant_id = app.tenant_id();
  if not found or l.deleted_at is not null or l.duplicate_of is not null or l.erasure_state <> 'none' then
    return 'lead_unavailable';
  end if;
  if not app.template_registered(t) then
    return 'template_unregistered';
  end if;
  v_bidx := case when t.channel = 'email' then l.email_bidx else l.phone_bidx end;
  if v_bidx is null then
    return 'no_contact';
  end if;
  if t.category = 'marketing' then
    if l.marketing_blocked then
      return 'marketing_blocked';
    end if;
    -- The age is read on the day of the send, in India.
    if not app.is_adult(l.dob_declared, l.dob_verified, (p_now at time zone 'Asia/Kolkata')::date) then
      return 'minor_marketing';
    end if;
  end if;
  select * into c from app.consents x
    where x.tenant_id = l.tenant_id and x.lead_id = l.id and x.purpose = t.consent_purpose
    order by x.seq desc limit 1;
  if not found then
    return 'no_opt_in';
  end if;
  -- The handover at 18 retired it: the latest row is the parent's, and the adult has not given their own yet.
  if exists (select 1 from app.consent_supersessions s where s.consent_id = c.id) then
    return 'no_opt_in';
  end if;
  if c.withdrawn_at is not null then
    return 'withdrawn';
  end if;
  -- A consent is for the number or the address it was given for. The ledger remembers both (consents_bind_contact).
  v_given_for := case when t.channel = 'email' then c.email_bidx else c.phone_bidx end;
  if v_given_for is distinct from v_bidx then
    return 'no_opt_in_for_number';
  end if;
  return null;
end
$$;
