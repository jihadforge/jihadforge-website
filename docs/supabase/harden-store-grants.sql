-- Run after proposed-store-changes.sql. Stage and review before production.
-- The storefront and administrative operations use the server-side service role.
begin;

revoke all privileges on table
  public.products, public.product_variants, public.product_images, public.orders,
  public.inventory_reservations, public.inventory_reservation_items
from public, anon, authenticated;

revoke all privileges on sequence public.orders_id_seq
from public, anon, authenticated;

-- Supabase reserves supabase_admin. Its defaults do not apply to objects
-- created by postgres. Keep all store relations owned by postgres and review
-- managed objects/defaults separately in verify-store-grants.sql.
alter default privileges for role postgres in schema public
  revoke all privileges on tables from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all privileges on sequences from public, anon, authenticated;

-- Abort rather than commit if another grant path still allows access or if
-- this would remove privileges needed by the application.
do $$
declare
  relation regclass;
  privilege text;
begin
  if exists (
    select 1
    from unnest(array[
      'public.products'::regclass, 'public.product_variants'::regclass,
      'public.product_images'::regclass, 'public.orders'::regclass,
      'public.inventory_reservations'::regclass, 'public.inventory_reservation_items'::regclass,
      'public.store_checkout_rate'::regclass, 'public.store_checkout_attempt'::regclass,
      'public.store_reservation_snapshot'::regclass, 'public.orders_id_seq'::regclass
    ]) as store_object(oid)
    join pg_class c on c.oid = store_object.oid
    where c.relowner <> 'postgres'::regrole::oid
  ) then
    raise exception 'Store relations must be owned by postgres for the hardened defaults to apply';
  end if;

  foreach relation in array array[
    'public.products'::regclass, 'public.product_variants'::regclass,
    'public.product_images'::regclass, 'public.orders'::regclass,
    'public.inventory_reservations'::regclass, 'public.inventory_reservation_items'::regclass,
    'public.store_checkout_rate'::regclass, 'public.store_checkout_attempt'::regclass,
    'public.store_reservation_snapshot'::regclass
  ] loop
    if has_table_privilege('anon', relation, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      or has_table_privilege('authenticated', relation, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      or has_any_column_privilege('anon', relation, 'SELECT,INSERT,UPDATE,REFERENCES')
      or has_any_column_privilege('authenticated', relation, 'SELECT,INSERT,UPDATE,REFERENCES') then
      raise exception 'Unexpected effective public access on %', relation;
    end if;
    if relation not in ('public.store_checkout_rate'::regclass, 'public.store_checkout_attempt'::regclass,
                        'public.store_reservation_snapshot'::regclass) then
      foreach privilege in array array['SELECT','INSERT','UPDATE','DELETE'] loop
        if not has_table_privilege('service_role', relation, privilege) then
          raise exception 'Missing service_role % on %', privilege, relation;
        end if;
      end loop;
    end if;
  end loop;

  if has_sequence_privilege('anon', 'public.orders_id_seq', 'USAGE,SELECT,UPDATE')
    or has_sequence_privilege('authenticated', 'public.orders_id_seq', 'USAGE,SELECT,UPDATE')
    or not has_sequence_privilege('service_role', 'public.orders_id_seq', 'USAGE') then
    raise exception 'Unexpected order sequence privileges';
  end if;

  if exists (
    select 1 from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    where d.defaclrole = 'postgres'::regrole::oid
      and d.defaclnamespace in (0, 'public'::regnamespace::oid)
      and d.defaclobjtype in ('r', 'S')
      and case when a.grantee = 0 then true else
        pg_has_role('anon', a.grantee, 'USAGE')
        or pg_has_role('authenticated', a.grantee, 'USAGE') end
  ) then
    raise exception 'Effective public table or sequence defaults for postgres remain; inspect global defaults or inherited grants';
  end if;
end;
$$;

commit;
