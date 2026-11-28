-- Run in the Supabase SQL editor. This script reads metadata only.
begin read only;

-- Inventory and checkout RPC signatures, execution roles, and complete definitions.
select n.nspname as schema_name, p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
       pg_get_userbyid(p.proowner) as owner, p.prosecdef as security_definer, p.proconfig,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_execute,
       pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where p.prokind = 'f' and n.nspname not in ('pg_catalog', 'information_schema')
  and p.proname in (
    'reserve_checkout_inventory', 'attach_checkout_session', 'release_checkout_reservation',
    'cancel_unattached_reservation', 'active_reserved_quantity', 'deduct_order_inventory',
    'get_pending_checkout_recovery', 'pending_reserved_by_others', 'prevent_duplicate_order_variants',
    'begin_store_checkout', 'finish_store_checkout',
    'queue_store_shipment', 'update_store_product_image', 'register_store_product_image'
  )
order by n.nspname, p.proname, arguments;

-- Actual table names and RLS status, including reservation tables with unknown names.
select n.nspname as schema_name, c.relname, c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as force_rls, pg_get_userbyid(c.relowner) as table_owner,
       has_table_privilege('anon', c.oid, 'SELECT') as anon_select_grant,
       has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select_grant,
       has_table_privilege('anon', c.oid, 'INSERT, UPDATE, DELETE') as anon_write_grant,
       has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE') as authenticated_write_grant
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p') and (
  (n.nspname = 'storage' and c.relname in ('objects', 'buckets'))
  or (n.nspname = 'public' and (c.relname ~ '(order|product|inventory|reservation|checkout)'))
)
order by n.nspname, c.relname;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where (schemaname = 'storage' and tablename in ('objects', 'buckets'))
   or (schemaname = 'public' and tablename ~ '(order|product|inventory|reservation|checkout)')
order by schemaname, tablename, policyname;

-- Existing columns, types, nullability, and defaults. No customer rows are read.
select table_name, column_name, data_type, udt_name, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name ~ '(order|product|inventory|reservation|checkout)'
order by table_name, ordinal_position;

select n.nspname as schema_name, c.relname as table_name, con.conname, con.contype,
       con.convalidated, pg_get_constraintdef(con.oid) as definition
from pg_constraint con join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname ~ '(order|product|inventory|reservation|checkout)'
order by c.relname, con.conname;

select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public' and tablename ~ '(order|product|inventory|reservation|checkout)'
order by tablename, indexname;

select t.typname, e.enumlabel, e.enumsortorder
from pg_type t join pg_enum e on e.enumtypid = t.oid
join pg_namespace n on n.oid = t.typnamespace
where n.nspname = 'public'
order by t.typname, e.enumsortorder;

select t.tgname, t.tgenabled, t.tgfoid::regprocedure as function_signature,
       pg_get_triggerdef(t.oid) as definition
from pg_trigger t where t.tgrelid = 'public.orders'::regclass and not t.tgisinternal;

select event_object_table, trigger_name, event_manipulation, action_timing, action_statement
from information_schema.triggers
where event_object_schema = 'public'
  and event_object_table ~ '(order|product|inventory|reservation|checkout)'
order by event_object_table, trigger_name, event_manipulation;

select id, public, file_size_limit, allowed_mime_types
from storage.buckets where id = 'products';

-- Existing normalized collisions, aggregated without exposing IDs or order data.
select count(*) as normalized_collision_groups from (
  select product_id, upper(trim(size)),
         replace(lower(trim(color)), 'grey', 'gray')
  from public.product_variants group by 1,2,3 having count(*) > 1
) conflicts;

rollback;
