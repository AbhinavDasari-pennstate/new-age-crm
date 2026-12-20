-- R1 gate follow-up: messaging honours a withdrawal written on a merged duplicate (plan/followups.md "From R1-M12 build" item 11).
--
-- app.send_block_reason is the one decision every send reads (the staff queue, the cancel step and the check just before a send leaves). It looked
-- up the latest ledger row of the ONE profile it was asked about. A person who enquired on the web (profile B) and was later merged into a walk-in
-- lead (profile A) withdraws on their Privacy and consent page, which lists B, so the withdrawal sits under B's id while A still holds its own
-- given row: a counselling template to A went out. app.consent_withdrawn_at (20261219900100) reads the ledger over the whole family
-- (app.privacy_family), the same question the staff Call and Reveal actions ask, so the guard asks it first and refuses with 'withdrawn'.
-- The per-profile lookup stays as it is: it still decides the opt-in and the number or address the consent was given for.
-- The function is main's latest body (20261219690100), with those lines added before that lookup. Owner and grants are kept (create or replace).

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
  -- The person withdrew this purpose on any profile of theirs: the web enquiry that was merged into this one, or this one. The ledger of a
  -- merged duplicate stays under its own id, so the lookup below, which is for this profile only, cannot see it.
  if app.consent_withdrawn_at(l.id, t.consent_purpose) is not null then
    return 'withdrawn';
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
