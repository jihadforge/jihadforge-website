-- Synthetic fixtures only. All fixture changes roll back.
begin;
do $$
declare
  product uuid;
  copy_id uuid;
  first_variant uuid;
  second_variant uuid;
  first_image uuid;
  second_image uuid;
  order_number bigint;
  sale_session text := 'cs_live_admin_fixture_' || gen_random_uuid()::text;
  test_session text := 'cs_test_admin_fixture_' || gen_random_uuid()::text;
  deduction_session text := 'cs_test_admin_deduction_' || gen_random_uuid()::text;
  run_slug text := 'admin-fixture-' || gen_random_uuid()::text;
  actor uuid := gen_random_uuid();
  holds uuid;
begin
  if has_function_privilege('anon','public.save_store_inventory(uuid,text,jsonb)','EXECUTE')
    or has_function_privilege('authenticated','public.duplicate_store_product(uuid,text)','EXECUTE')
    or has_function_privilege('authenticated','public.search_store_orders(text,text,date,date,boolean)','EXECUTE')
    or has_table_privilege('authenticated','public.store_order_notes','SELECT')
    or has_table_privilege('service_role','public.inventory_adjustments','UPDATE,DELETE')
    or has_table_privilege('service_role','public.store_order_notes','UPDATE,DELETE')
    or not has_table_privilege('service_role','public.store_order_notes','INSERT') then
    raise exception 'Unexpected admin operation privileges';
  end if;
  insert into public.products(slug,name,price_amount,currency,status)
    values (run_slug,'Admin fixture',3499,'usd','draft') returning id into product;
  perform public.create_store_variants(actor, product, '[{"size":"S","color":"Gray","quantity":2},{"size":"M","color":"Gray","quantity":0}]');
  select id into first_variant from public.product_variants where product_id=product and size='S';
  select id into second_variant from public.product_variants where product_id=product and size='M';
  begin
    perform public.create_store_variants(actor, product, '[{"size":"L","color":"Gray","quantity":0},{"size":" m ","color":"GREY","quantity":0}]');
    raise exception 'Duplicate matrix unexpectedly succeeded';
  exception when unique_violation then null;
  end;
  if (select count(*) from public.product_variants where product_id=product) <> 2
    then raise exception 'Matrix did not roll back'; end if;

  perform public.save_store_inventory(actor,'Counted stock', jsonb_build_array(
    jsonb_build_object('product',product,'variant',first_variant,'expected',2,'quantity',3),
    jsonb_build_object('product',product,'variant',second_variant,'expected',0,'quantity',2)));
  if (select count(*) from public.inventory_adjustments
    where product_id=product and reason='Counted stock' and actor_id=actor and delta in (1,2)) <> 2 then
    raise exception 'Stock audit entries missing';
  end if;
  begin
    perform public.save_store_inventory(actor,'Stale batch', jsonb_build_array(
      jsonb_build_object('product',product,'variant',first_variant,'expected',3,'quantity',5),
      jsonb_build_object('product',product,'variant',second_variant,'expected',0,'quantity',5)));
    raise exception 'Stale batch unexpectedly succeeded';
  exception when raise_exception then
    if sqlerrm <> 'Stock changed or is reserved' then raise; end if;
  end;

  if (select inventory_quantity from public.product_variants where id=first_variant) <> 3
    or exists(select 1 from public.inventory_adjustments where product_id=product and reason='Stale batch')
    then raise exception 'Stock batch or audit did not roll back'; end if;

  holds := public.reserve_store_checkout(jsonb_build_array(jsonb_build_object('variant_id', first_variant, 'quantity', 1)),
    now()+interval '45 minutes', actor);
  if holds is null or not exists(select 1 from public.store_inventory_overview()
    where variant_id=first_variant and on_hand=3 and held=1 and available=2)
    then raise exception 'Overview does not reflect pending reservations'; end if;
  begin
    perform public.save_store_inventory(actor,'Below hold', jsonb_build_array(
      jsonb_build_object('product',product,'variant',first_variant,'expected',3,'quantity',0)));
    raise exception 'Reserved stock was overwritten';
  exception when raise_exception then
    if sqlerrm <> 'Stock changed or is reserved' then raise; end if;
  end;

  perform public.start_store_reservation(holds::text, actor);
  perform public.attach_checkout_session(holds, deduction_session);
  insert into public.orders(stripe_session_id,customer_email,items,subtotal_amount,total_amount,payment_status)
    values (deduction_session,'fixture@example.invalid',
      jsonb_build_array(jsonb_build_object('variantId',first_variant,'productId',run_slug,'quantity',1,'size','S','color','Gray')),
      3499,3499,'paid');
  perform public.deduct_store_order_logged(deduction_session);
  perform public.deduct_store_order_logged(deduction_session);
  perform public.release_checkout_reservation(deduction_session);
  if (select inventory_quantity from public.product_variants where id=first_variant) <> 2
    or (select status from public.inventory_reservations where id=holds) <> 'confirmed'
    or (select count(*) from public.inventory_adjustments
      where variant_id=first_variant and operation_id=deduction_session and source='order' and delta=-1) <> 1
    then raise exception 'Settled order audit or idempotency failed'; end if;

  insert into public.product_images(product_id,image_url,alt_text,position,is_featured)
    values (product,'https://example.invalid/a.png','Front view',0,true) returning id into first_image;
  insert into public.product_images(product_id,image_url,alt_text,position,is_color_main,color)
    values (product,'https://example.invalid/b.png','Side view',1,true,'Gray') returning id into second_image;
  perform public.move_store_image(product,second_image,-1);
  if not exists(select 1 from public.product_images where id=second_image and position=0 and is_color_main)
    or not exists(select 1 from public.product_images where id=first_image and position=1 and is_featured)
    then raise exception 'Image reorder altered gallery semantics'; end if;
  perform public.duplicate_store_product(product, run_slug || '-copy');
  select id into copy_id from public.products where slug=run_slug || '-copy' and status='draft';
  if copy_id is null
    or (select count(*) from public.product_variants where product_id=copy_id and inventory_quantity=0 and sku is null) <> 2
    or (select count(*) from public.product_images where product_id=copy_id and alt_text is not null) <> 2
    or exists(select 1 from public.inventory_adjustments where product_id=copy_id)
    then raise exception 'Draft copy did not preserve expected catalog fields'; end if;

  insert into public.orders(stripe_session_id,customer_email,items,subtotal_amount,total_amount,payment_status,inventory_deducted,tracking_number)
    values (sale_session,'fixture@example.invalid','[]',0,0,'no_payment_required',true,run_slug) returning id into order_number;
  insert into public.orders(stripe_session_id,customer_email,items,subtotal_amount,total_amount,payment_status,inventory_deducted,tracking_number)
    values (test_session,'fixture@example.invalid','[]',0,0,'paid',true,run_slug);
  insert into public.store_order_notes(order_id, actor_id, note) values (order_number,actor,'Synthetic note');
  if (select count(*) from public.search_store_orders(run_slug,null,null,null,true)) <> 1
    or (select count(*) from public.search_store_orders('#' || order_number,null,null,null,true)) <> 1
    or not exists(select 1 from public.store_order_notes where order_id=order_number and actor_id=actor)
    then raise exception 'Order search, test exclusion, or notes failed'; end if;
  raise notice 'PASS admin RPC permissions, atomic audit, reservation safeguards, matrix, duplicate, image order, notes, and report filters';
end;
$$;
rollback;
