begin;

create function public.store_product_deletion_blocker(p_product uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  product public.products%rowtype;
  variant_ids text[];
begin
  select * into product from public.products where id = p_product;
  if not found then return 'missing'; end if;
  if product.status is null or product.status not in ('draft','archived') then return 'status'; end if;

  if exists (select 1 from public.product_variants
      where product_id = p_product and inventory_quantity is distinct from 0) then
    return 'stock';
  end if;

  select coalesce(array_agg(id::text), array[]::text[]) into variant_ids
    from public.product_variants where product_id = p_product;
  if exists (
    select 1 from public.inventory_reservation_items ri
      join public.product_variants v on v.id = ri.variant_id where v.product_id = p_product
  ) or exists (
    select 1 from public.store_reservation_snapshot s
      cross join lateral jsonb_array_elements(s.items) as line(item)
      where lower(trim(item->>'variant_id')) = any(variant_ids)
  ) then return 'reservation'; end if;

  -- A product-level reference is sufficient even for legacy orders that
  -- omit size, color, or variant ID. Existing variant IDs also stand alone.
  if exists (
    select 1 from public.orders o
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(o.items) = 'array' then o.items else '[]'::jsonb end
      ) as line(item)
    where lower(trim(item->>'productId')) in (lower(product.slug), p_product::text)
       or lower(trim(item->>'variantId')) = any(variant_ids)
  ) then return 'order'; end if;

  return null;
end;
$$;

create function public.delete_store_product(p_product uuid, p_confirmation text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  product public.products%rowtype;
  blocker text;
begin
  -- Same ordering as inventory, checkout, and duplication. The order lock
  -- covers legacy JSON references that have no foreign key to products.
  perform pg_advisory_xact_lock(987654321::bigint);
  lock table public.orders in share mode;
  lock table public.product_images in share row exclusive mode;
  select * into product from public.products where id = p_product for update;
  if not found then return 'missing'; end if;
  if p_confirmation is distinct from product.name then return 'confirmation'; end if;
  perform 1 from public.product_variants where product_id = p_product order by id for update;

  blocker := public.store_product_deletion_blocker(p_product);
  if blocker is not null then return blocker; end if;

  -- Existing cascades unlink this product's image and variant rows only.
  -- Storage objects, other products, and the audit ledger are untouched.
  delete from public.products where id = p_product;
  return 'deleted:' || product.slug;
end;
$$;

revoke all on function public.store_product_deletion_blocker(uuid),
  public.delete_store_product(uuid,text) from public, anon, authenticated;
grant execute on function public.store_product_deletion_blocker(uuid),
  public.delete_store_product(uuid,text) to service_role;
commit;
