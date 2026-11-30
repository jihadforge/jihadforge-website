begin;

create function public.delete_store_variant(p_product uuid, p_variant uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  variant public.product_variants%rowtype;
  product_slug text;
begin
  -- Serialize with checkout reservations, deduction and admin stock changes.
  perform pg_advisory_xact_lock(987654321::bigint);
  select * into variant from public.product_variants
    where id = p_variant and product_id = p_product for update;
  if not found then return 'missing'; end if;

  if variant.inventory_quantity is distinct from 0 then return 'stock'; end if;
  if exists (
    select 1 from public.inventory_reservation_items where variant_id = p_variant
  ) then return 'reservation'; end if;

  select slug into strict product_slug from public.products where id = p_product;
  if exists (
    select 1
    from public.orders o
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(o.items) = 'array' then o.items else '[]'::jsonb end
    ) as line(item)
    where lower(trim(item->>'variantId')) = p_variant::text
       or (
         trim(item->>'productId') in (product_slug, p_product::text)
         and lower(trim(item->>'size')) = lower(trim(variant.size))
         and replace(lower(trim(item->>'color')), 'grey', 'gray') =
             replace(lower(trim(variant.color)), 'grey', 'gray')
       )
  ) then return 'order'; end if;

  delete from public.product_variants where id = p_variant and product_id = p_product;
  return 'deleted:' || product_slug;
end;
$$;

revoke all on function public.delete_store_variant(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_store_variant(uuid, uuid) to service_role;

commit;
