begin read only;

do $$
declare
  signature text;
begin
  foreach signature in array array[
    'public.delete_store_variant(uuid,uuid)',
    'public.save_store_inventory(uuid,text,jsonb)',
    'public.store_inventory_overview()',
    'public.create_store_variants(uuid,uuid,jsonb)',
    'public.duplicate_store_product(uuid,text)',
    'public.move_store_image(uuid,uuid,integer)',
    'public.search_store_orders(text,text,date,date,boolean)',
    'public.deduct_store_order_logged(text)'
  ] loop
    if to_regprocedure(signature) is null
      or has_function_privilege('anon',signature,'EXECUTE')
      or has_function_privilege('authenticated',signature,'EXECUTE')
      or not has_function_privilege('service_role',signature,'EXECUTE') then
      raise exception 'Unexpected RPC permissions for %', signature;
    end if;
  end loop;

  if not exists(select 1 from pg_trigger
    where tgrelid='public.product_variants'::regclass and tgname='record_inventory_adjustment' and tgenabled='O')
    or not (select relrowsecurity from pg_class where oid='public.inventory_adjustments'::regclass)
    or not (select relrowsecurity from pg_class where oid='public.store_order_notes'::regclass)
    or has_table_privilege('anon','public.inventory_adjustments','SELECT')
    or has_table_privilege('authenticated','public.store_order_notes','SELECT')
    or has_table_privilege('service_role','public.inventory_adjustments','INSERT,UPDATE,DELETE,TRUNCATE')
    or has_table_privilege('service_role','public.store_order_notes','UPDATE,DELETE,TRUNCATE')
    or not has_table_privilege('service_role','public.inventory_adjustments','SELECT')
    or not has_table_privilege('service_role','public.store_order_notes','INSERT')
    then raise exception 'Unexpected inventory audit or order notes configuration'; end if;

  if not exists(select 1 from pg_attribute where attrelid='public.orders'::regclass
    and attname='merchant_notice_deadline' and not attisdropped)
    then raise exception 'Merchant notification columns missing'; end if;
  raise notice 'PASS admin operations schema and grants';
end;
$$;

rollback;
