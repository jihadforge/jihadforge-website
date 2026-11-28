-- Run before and after harden-store-grants.sql. The before results establish
-- the current ACL baseline, including whether the failed attempt left grants.
begin read only;

select current_user as runner, current_setting('server_version') as server_version;

select c.relname, pg_get_userbyid(c.relowner) as owner, c.relrowsecurity as rls,
       has_table_privilege('anon', c.oid, 'TRUNCATE') as anon_truncate,
       has_table_privilege('authenticated', c.oid, 'TRUNCATE') as authenticated_truncate,
       has_any_column_privilege('anon', c.oid, 'REFERENCES') as anon_references,
       has_any_column_privilege('authenticated', c.oid, 'REFERENCES') as authenticated_references,
       has_table_privilege('service_role', c.oid, 'SELECT')
         and has_table_privilege('service_role', c.oid, 'INSERT')
         and has_table_privilege('service_role', c.oid, 'UPDATE')
         and has_table_privilege('service_role', c.oid, 'DELETE') as service_crud
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relname in ('products', 'product_variants', 'product_images', 'orders',
    'inventory_reservations', 'inventory_reservation_items',
    'store_checkout_rate', 'store_checkout_attempt', 'store_reservation_snapshot')
order by c.relname;

select pg_get_userbyid(c.relowner) as order_sequence_owner,
       has_sequence_privilege('anon', c.oid, 'USAGE,SELECT,UPDATE') as anon_access,
       has_sequence_privilege('authenticated', c.oid, 'USAGE,SELECT,UPDATE') as authenticated_access,
       has_sequence_privilege('service_role', c.oid, 'USAGE') as service_usage
from pg_class c where c.oid = 'public.orders_id_seq'::regclass;

select pg_get_userbyid(d.defaclrole) as creator,
       coalesce(n.nspname::text, '(global)') as scope,
       case d.defaclobjtype when 'r' then 'table' else 'sequence' end as object_type,
       case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end as grantee,
       string_agg(a.privilege_type, ', ' order by a.privilege_type) as privileges
from pg_default_acl d
left join pg_namespace n on n.oid = d.defaclnamespace
cross join lateral aclexplode(d.defaclacl) a
where d.defaclrole in ('postgres'::regrole::oid, 'supabase_admin'::regrole::oid)
  and d.defaclnamespace in (0, 'public'::regnamespace::oid)
  and d.defaclobjtype in ('r', 'S')
  and a.grantee in (0, 'anon'::regrole::oid, 'authenticated'::regrole::oid, 'service_role'::regrole::oid)
group by 1, 2, 3, 4
order by 1, 2, 3, 4;

-- Managed objects in public require review. Do not move an extension as part
-- of this migration without separately checking application dependencies.
select c.relname as managed_relation, c.relkind
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relowner = 'supabase_admin'::regrole::oid
  and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
order by c.relname;

rollback;
