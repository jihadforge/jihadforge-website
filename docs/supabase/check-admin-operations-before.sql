begin read only;

do $$
declare
  signature text;
begin
  if current_database() <> 'postgres' or current_user <> 'postgres' then
    raise exception 'Unexpected migration database or runner';
  end if;

  foreach signature in array array[
    'public.mutate_store_variant(text,text,text,jsonb)',
    'public.active_reserved_quantity(uuid)',
    'public.reserve_store_checkout(jsonb,timestamp with time zone,uuid)',
    'public.deduct_order_inventory(text)',
    'public.release_checkout_reservation(text)'
  ] loop
    if to_regprocedure(signature) is null
      or has_function_privilege('anon',signature,'EXECUTE')
      or has_function_privilege('authenticated',signature,'EXECUTE')
      or not has_function_privilege('service_role',signature,'EXECUTE') then
      raise exception 'Missing or unrestricted prerequisite RPC %', signature;
    end if;
  end loop;

  if to_regclass('public.store_reservation_snapshot') is null
    or has_table_privilege('anon','public.product_variants','TRUNCATE')
    or has_table_privilege('authenticated','public.product_variants','TRUNCATE') then
    raise exception 'Base schema or grant hardening is incomplete';
  end if;

  if to_regprocedure('public.delete_store_variant(uuid,uuid)') is not null
    or to_regclass('public.inventory_adjustments') is not null
    or to_regclass('public.store_order_notes') is not null
    or to_regprocedure('public.save_store_inventory(uuid,text,jsonb)') is not null then
    raise exception 'Variant or admin migration is already present. Review installed objects before continuing.';
  end if;

  if not exists(select 1 from pg_attribute where attrelid='public.orders'::regclass
    and attname='discount_amount' and not attisdropped) then
    raise exception 'Base order columns are missing';
  end if;
  if exists(select 1 from public.inventory_reservations where status = 'pending') then
    raise exception 'Pending reservations must be reconciled before cutover';
  end if;
  raise notice 'PASS admin release dependencies and reservation preflight';
end;
$$;

rollback;
