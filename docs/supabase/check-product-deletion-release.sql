-- Supply product_deletion_installed=false before migration and true afterward.
begin read only;
do $$
begin
  if current_database() <> 'postgres' or current_user <> 'postgres' then
    raise exception 'Unexpected database or runner';
  end if;
  if to_regprocedure('public.delete_store_variant(uuid,uuid)') is null
    or to_regprocedure('public.save_store_inventory(uuid,text,jsonb)') is null
    or to_regprocedure('public.reserve_store_checkout(jsonb,timestamp with time zone,uuid)') is null
    or to_regprocedure('public.duplicate_store_product(uuid,text)') is null
    or to_regclass('public.store_reservation_snapshot') is null
    or to_regclass('public.inventory_adjustments') is null
    or to_regclass('public.store_order_notes') is null then
    raise exception 'Base inventory, variant deletion or admin operations schema is missing';
  end if;
  if (select count(*) from pg_constraint where contype='f' and convalidated
      and confrelid='public.products'::regclass and confdeltype='c'
      and ((conrelid='public.product_variants'::regclass and conname='product_variants_product_id_fkey')
        or (conrelid='public.product_images'::regclass and conname='product_images_product_id_fkey'))) <> 2
    or not exists(select 1 from pg_constraint where contype='f' and convalidated
        and conrelid='public.inventory_reservation_items'::regclass
        and confrelid='public.product_variants'::regclass
        and conname='inventory_reservation_items_variant_id_fkey' and confdeltype in ('a','r')) then
    raise exception 'Unexpected catalog cascade or reservation FK';
  end if;
  if exists(select 1 from public.inventory_reservations where status='pending') then
    raise exception 'Pending reservations must be reconciled before release';
  end if;
  if (select count(*) from public.product_variants v join public.products p on p.id=v.product_id
      where p.slug='awrah-forge-shorts' and p.status='active' and v.active) <> 16
    or (select coalesce(sum(v.inventory_quantity),0) from public.product_variants v
      join public.products p on p.id=v.product_id
      where p.slug='awrah-forge-shorts' and p.status='active' and v.active) <> 95 then
    raise exception 'The approved 95-unit inventory baseline changed. Reconcile before proceeding.';
  end if;
  if exists(select 1 from pg_class where oid in ('public.products'::regclass,'public.product_variants'::regclass,
    'public.product_images'::regclass,'public.orders'::regclass,'public.inventory_reservations'::regclass,
    'public.inventory_reservation_items'::regclass,'public.inventory_adjustments'::regclass) and not relrowsecurity) then
    raise exception 'Required store RLS is disabled';
  end if;
end;
$$;

\if :product_deletion_installed
do $$
declare signature text;
begin
  foreach signature in array array['public.delete_store_product(uuid,text)','public.store_product_deletion_blocker(uuid)'] loop
    if not exists(select 1 from pg_proc where oid=to_regprocedure(signature) and prosecdef
      and proconfig @> array['search_path=""'])
      or has_function_privilege('anon',signature,'EXECUTE')
      or has_function_privilege('authenticated',signature,'EXECUTE')
      or not has_function_privilege('service_role',signature,'EXECUTE') then
      raise exception 'Unexpected product deletion RPC configuration: %', signature;
    end if;
  end loop;
end;
$$;
\else
do $$
begin
  if to_regprocedure('public.delete_store_product(uuid,text)') is not null
    or to_regprocedure('public.store_product_deletion_blocker(uuid)') is not null then
    raise exception 'Product deletion functions already present. Inspect state before proceeding.';
  end if;
end;
$$;
\endif
rollback;
