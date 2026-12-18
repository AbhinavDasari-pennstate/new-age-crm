# Follow-ups carried between milestones

Each item names the milestone whose builder must close it. Builders: read the items for your milestone before starting.

## From R1-M3 review (PASS 9a79f6f, 2026-12-18)

None of these can be reached today (no write function in `api` yet). Each must be closed by the milestone that first makes it reachable.

1. **Write policies coarser than blueprint 4.3** (first milestone adding a lead write function, likely R1-M8):
   - TC cannot move a queue lead to another stage (WITH CHECK denies it), though 4.3 gives TC `lead.edit` (fields, stage).
   - CNS can move its own lead to another team, though `lead.assign` is "." for CNS.
   - CNS can create a lead owned by another counsellor.
   - Add matrix rows whose update moves a row across owner, team or stage (today the update templates only touch `updated_at`).
2. **ADM self-grant** (before the Users and Roles setup page, R1-M5 or the milestone adding membership writes): ADM can insert a DIR membership for itself. Default rule, pending Abhinav: no one grants themselves any role; granting DIR needs a second approver.
3. **Soft-deleted staff keep access** (R1-M5): helpers check `status` only. Add `su.deleted_at is null`, and the same for account holders, with a pgTAP case.
4. **Parent link to an adult profile** (R1-M7): nothing stops a `can_view` link to an adult's profile, which would give that parent contact and sensitive data. Enforce with the turning-18 rules when link writes land.
5. **Limited grants need their own definer function** (milestone adding the first limited view): policies call `app.can` without `allow_limited`, so a limited view cannot opt in through RLS.
6. **Hosted Supabase exposure** (R1-M1 deploy): `api`-only exposure is set in `supabase/config.jsonc`, which governs the local stack only; set the same on each hosted project.
7. Minor: `staff_users` (P2) readable by ADM at aal1; `leads` lacks `sub_reason`, DOB source document and `lead_score` (R5); `list_leads` checks permissions per row with no cache (watch on large colleges, R1-M16 performance).
