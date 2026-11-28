-- Synthetic fixtures only. Run against the verified isolated staging pooler.
-- The caller supplies the transaction with psql --single-transaction.
do $seed$
begin
  if exists (select 1 from public.orders)
     or exists (select 1 from public.inventory_reservations)
     or exists (
       select 1 from public.products
       where slug not in (
         'staging-training-shorts', 'staging-last-unit',
         'staging-draft-product', 'staging-archived-product'
       )
     ) then
    raise exception 'Expected an empty storefront or its original staging fixtures';
  end if;
end;
$seed$;

insert into public.products (slug, name, description, price_amount, status)
values
  ('staging-training-shorts', 'Staging Training Shorts', 'Synthetic test product.', 3500, 'active'),
  ('staging-last-unit', 'Staging Last Unit', 'Synthetic stock contention fixture.', 1800, 'active'),
  ('staging-draft-product', 'Staging Draft Product', 'Synthetic visibility fixture.', 1000, 'draft'),
  ('staging-archived-product', 'Staging Archived Product', 'Synthetic visibility fixture.', 1000, 'archived')
on conflict (slug) do nothing;

insert into public.product_variants (product_id, size, color, sku, inventory_quantity)
select p.id, v.size, v.color, v.sku, v.stock
from (values
  ('staging-training-shorts', 'M', 'Black', 'STAGING-TRAINING-M-BLK', 12),
  ('staging-training-shorts', 'L', 'Grey', 'STAGING-TRAINING-L-GRY', 12),
  ('staging-last-unit', 'M', 'Black', 'STAGING-LAST-M-BLK', 1),
  ('staging-draft-product', 'M', 'Black', 'STAGING-DRAFT-M-BLK', 2),
  ('staging-archived-product', 'M', 'Black', 'STAGING-ARCHIVED-M-BLK', 2)
) as v(slug, size, color, sku, stock)
join public.products p on p.slug = v.slug
on conflict (product_id, size, color) do nothing;
