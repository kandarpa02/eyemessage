-- 0005: explicit privileges for the server-only service_role.
--
-- This project's default ACL for service_role is minimal (TRUNCATE/REFERENCES/
-- TRIGGER only), so server-side maintenance and the live verification suite
-- cannot read or delete rows. service_role bypasses RLS by design and its key is
-- never shipped to the browser, so granting full DML here is intended. Client
-- roles (anon/authenticated) are deliberately untouched.
--
-- The default privileges keep future migrations from reintroducing this gap.

grant select, insert, update, delete on all tables in schema public to service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
