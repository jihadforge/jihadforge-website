-- Isolated staging only. The new table and sequence are rolled back.
\set ON_ERROR_STOP on
\ir verify-store-grants.sql

begin;

do $$
begin
  if current_user <> 'postgres' then
    raise exception 'Run as postgres to exercise the application creator defaults';
  end if;
end;
$$;

create table public.jf_staging_acl_probe (id bigint primary key);
create sequence public.jf_staging_acl_probe_seq;

do $$
declare
  visitor text;
  relation regclass;
  privilege text;
begin
  foreach visitor in array array['anon', 'authenticated'] loop
    foreach relation in array array[
      'public.products'::regclass, 'public.product_variants'::regclass,
      'public.product_images'::regclass, 'public.orders'::regclass,
      'public.inventory_reservations'::regclass, 'public.inventory_reservation_items'::regclass,
      'public.store_checkout_rate'::regclass, 'public.store_checkout_attempt'::regclass,
      'public.store_reservation_snapshot'::regclass, 'public.jf_staging_acl_probe'::regclass
    ] loop
      if has_table_privilege(visitor, relation, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        or has_any_column_privilege(visitor, relation, 'SELECT,INSERT,UPDATE,REFERENCES') then
        raise exception '% has unexpected access to %', visitor, relation;
      end if;
    end loop;
    if has_sequence_privilege(visitor, 'public.orders_id_seq', 'USAGE,SELECT,UPDATE')
      or has_sequence_privilege(visitor, 'public.jf_staging_acl_probe_seq', 'USAGE,SELECT,UPDATE') then
      raise exception '% has unexpected sequence access', visitor;
    end if;
  end loop;

  foreach relation in array array[
    'public.products'::regclass, 'public.product_variants'::regclass,
    'public.product_images'::regclass, 'public.orders'::regclass,
    'public.inventory_reservations'::regclass, 'public.inventory_reservation_items'::regclass
  ] loop
    foreach privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
      if not has_table_privilege('service_role', relation, privilege) then
        raise exception 'service_role lacks % on %', privilege, relation;
      end if;
    end loop;
  end loop;
  if not has_sequence_privilege('service_role', 'public.orders_id_seq', 'USAGE') then
    raise exception 'service_role lacks order sequence usage';
  end if;
end;
$$;

rollback;

select to_regclass('public.jf_staging_acl_probe') is null
   and to_regclass('public.jf_staging_acl_probe_seq') is null as probe_objects_rolled_back;
