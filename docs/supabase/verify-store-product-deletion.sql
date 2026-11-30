-- Synthetic-only assertions. Every fixture is rolled back.
begin;
do $$
declare
  marker text := 'delete-fixture-' || gen_random_uuid();
  product uuid;
  variant uuid;
  copy_id uuid;
  hold uuid;
  shared_url text := 'https://example.invalid/shared-product-test.jpg';
begin
  if has_function_privilege('anon','public.delete_store_product(uuid,text)','EXECUTE')
    or has_function_privilege('authenticated','public.delete_store_product(uuid,text)','EXECUTE')
    or has_function_privilege('anon','public.store_product_deletion_blocker(uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.store_product_deletion_blocker(uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.delete_store_product(uuid,text)','EXECUTE')
    or not has_function_privilege('service_role','public.store_product_deletion_blocker(uuid)','EXECUTE')
    then raise exception 'Unexpected product deletion permissions'; end if;

  insert into public.products(slug,name,price_amount,currency,status)
    values (marker,'Deletion Fixture',1000,'usd','active') returning id into product;
  insert into public.product_variants(product_id,size,color,inventory_quantity)
    values (product,'M','Gray',1) returning id into variant;
  insert into public.product_images(product_id,image_url,position,is_featured) values (product,shared_url,0,true);
  perform public.duplicate_store_product(product, marker || '-copy');
  select id into strict copy_id from public.products where slug=marker||'-copy';

  if public.delete_store_product(product,'Deletion Fixture') is distinct from 'status'
    or public.delete_store_product(product,'deletion fixture') is distinct from 'confirmation'
    then raise exception 'Status or exact name check failed'; end if;
  update public.products set status='archived' where id=product;
  if public.store_product_deletion_blocker(product) is distinct from 'stock'
    or public.delete_store_product(product,'Deletion Fixture') is distinct from 'stock'
    then raise exception 'Stock protection failed'; end if;
  update public.product_variants set inventory_quantity=0 where id=variant;

  insert into public.inventory_reservations(status,expires_at) values ('released',now()) returning id into hold;
  insert into public.inventory_reservation_items(reservation_id,variant_id,quantity) values (hold,variant,1);
  if public.delete_store_product(product,'Deletion Fixture') is distinct from 'reservation'
    then raise exception 'Released reservation history was ignored'; end if;
  delete from public.inventory_reservation_items where reservation_id=hold;
  insert into public.store_reservation_snapshot(reservation_id,owner,items,state)
    values (hold,gen_random_uuid(),jsonb_build_array(jsonb_build_object('variant_id',variant,'quantity',1)), 'recovered');
  if public.delete_store_product(product,'Deletion Fixture') is distinct from 'reservation'
    then raise exception 'Reservation snapshot history was ignored'; end if;
  delete from public.store_reservation_snapshot where reservation_id=hold;

  insert into public.orders(stripe_session_id,customer_email,items,subtotal_amount,total_amount)
    values (marker,'fixture@example.invalid',jsonb_build_array(jsonb_build_object('variantId',variant)),1000,1000);
  if public.delete_store_product(product,'Deletion Fixture') is distinct from 'order'
    then raise exception 'Stable variant order reference was ignored'; end if;
  update public.orders set items=jsonb_build_array(jsonb_build_object('productId',product)) where stripe_session_id=marker;
  if public.delete_store_product(product,'Deletion Fixture') is distinct from 'order'
    then raise exception 'Stable product order reference was ignored'; end if;
  update public.orders set items=jsonb_build_array(jsonb_build_object('productId',marker)) where stripe_session_id=marker;
  if public.delete_store_product(product,'Deletion Fixture') is distinct from 'order'
    then raise exception 'Legacy product order reference was ignored'; end if;
  if not exists(select 1 from public.orders where stripe_session_id=marker)
    or not exists(select 1 from public.inventory_reservations where id=hold)
    then raise exception 'Historical records were modified'; end if;
  delete from public.orders where stripe_session_id=marker;

  begin
    if public.delete_store_product(product,'Deletion Fixture') is distinct from 'deleted:' || marker
      then raise exception 'Eligible archival fixture was not deleted'; end if;
    raise sqlstate 'ZX001' using message='Force rollback of the deletion';
  exception when sqlstate 'ZX001' then null;
  end;
  if not exists(select 1 from public.products where id=product)
    or not exists(select 1 from public.product_variants where id=variant)
    or not exists(select 1 from public.product_images i where i.product_id=product and i.image_url=shared_url)
    then raise exception 'Rollback did not restore associated rows'; end if;
  if public.delete_store_product(product,'Deletion Fixture') is distinct from 'deleted:' || marker
    or public.delete_store_product(product,'Deletion Fixture') is distinct from 'missing'
    then raise exception 'Eligible product deletion or retry failed'; end if;
  if exists(select 1 from public.product_variants where id=variant)
    or exists(select 1 from public.product_images where product_id=product)
    or not exists(select 1 from public.product_images i where i.product_id=copy_id and i.image_url=shared_url)
    or not exists(select 1 from public.inventory_adjustments where product_id=product and variant_id=variant)
    then raise exception 'Associated rows, shared links or adjustment history were handled incorrectly'; end if;
  raise notice 'PASS eligibility, shared image links, historical references, audit retention, rollback and permissions';
end;
$$;
rollback;
