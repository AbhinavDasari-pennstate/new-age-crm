-- R1-M5, after R1-M4: every write to a role grant is audited (blueprint 4.5 item 10: role changes are audit events).
-- membership_grants was created in 20261218300200, after the audit triggers of 20261218200200 were attached to the
-- tables that existed then, so it has none. The same two triggers go on it here, enabled always.
--
-- app.otp_requests and app.otp_lockouts are the one named exemption, tested in audit_chain.test.sql. They take a
-- write for every sign-in attempt from anyone on the internet, and each audit row takes the chain's single lock, so
-- auditing them would let a script that only asks for codes queue every staff write behind it. They hold keyed
-- hashes and counts: no tenant, no name, no number, no address.
create trigger audit_write after insert or update or delete on app.membership_grants
  for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.membership_grants
  for each statement execute function app.audit_truncate();
alter table app.membership_grants enable always trigger audit_write;
alter table app.membership_grants enable always trigger audit_truncate;
