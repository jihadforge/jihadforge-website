begin;

create table public.inventory_adjustments (
  id bigint generated always as identity primary key,
  product_id uuid not null,
  product_name text not null,
  variant_id uuid not null,
  size text not null,
  color text not null,
  sku text,
  before_quantity integer not null,
  after_quantity integer not null,
  delta integer generated always as (after_quantity - before_quantity) stored,
  reason text not null,
  actor_id uuid,
  source text not null,
  operation_id text not null,
  created_at timestamptz not null default clock_timestamp()
);
create table public.store_order_notes (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id),
  actor_id uuid not null,
  note text not null check (char_length(trim(note)) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);
create index store_order_notes_order_id_idx on public.store_order_notes(order_id, id);
alter table public.inventory_adjustments enable row level security;
alter table public.store_order_notes enable row level security;
revoke all on public.inventory_adjustments, public.store_order_notes from public, anon, authenticated, service_role;
grant select on public.inventory_adjustments, public.store_order_notes to service_role;
grant insert on public.store_order_notes to service_role;
revoke all on sequence public.inventory_adjustments_id_seq, public.store_order_notes_id_seq from public, anon, authenticated, service_role;
grant usage on sequence public.store_order_notes_id_seq to service_role;

alter table public.orders
  add column merchant_notice_recipient text,
  add column merchant_notice_deadline timestamptz,
  add column merchant_notice_sent_at timestamptz;
create index store_merchant_notice_pending_idx on public.orders(merchant_notice_deadline)
  where merchant_notice_sent_at is null and merchant_notice_deadline is not null;

create function public.record_inventory_adjustment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  prior integer := 0;
  actor uuid := nullif(current_setting('jihadforge.inventory_actor', true), '')::uuid;
begin
  if tg_op = 'UPDATE' then prior := old.inventory_quantity; end if;
  if prior = new.inventory_quantity then return new; end if;
  insert into public.inventory_adjustments (
    product_id, product_name, variant_id, size, color, sku, before_quantity, after_quantity,
    reason, actor_id, source, operation_id
  )
  select new.product_id, p.name, new.id, new.size, new.color, new.sku, prior, new.inventory_quantity,
    coalesce(nullif(current_setting('jihadforge.inventory_reason', true), ''),
      case when actor is null then 'System stock change' else 'Opening stock' end),
    actor, case when actor is not null then 'admin'
      when nullif(current_setting('jihadforge.inventory_operation', true), '') is not null then 'order'
      else 'system' end,
    coalesce(nullif(current_setting('jihadforge.inventory_operation', true), ''), txid_current()::text)
  from public.products p where p.id = new.product_id;
  return new;
end;
$$;
create trigger record_inventory_adjustment after insert or update of inventory_quantity
  on public.product_variants for each row execute function public.record_inventory_adjustment();

create function public.deduct_store_order_logged(p_stripe_session_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('jihadforge.inventory_actor', '', true);
  perform set_config('jihadforge.inventory_operation', p_stripe_session_id, true);
  perform set_config('jihadforge.inventory_reason', 'Settled order deduction', true);
  perform public.deduct_order_inventory(p_stripe_session_id);
end;
$$;
revoke all on function public.deduct_store_order_logged(text) from public, anon, authenticated;
grant execute on function public.deduct_store_order_logged(text) to service_role;

create function public.save_store_inventory(p_actor uuid, p_reason text, p_rows jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare row_data record; changed integer := 0;
begin
  if p_actor is null or coalesce(char_length(trim(p_reason)),0) not between 1 and 300
    or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Invalid inventory adjustment'; end if;
  if jsonb_array_length(p_rows) not between 1 and 200 then raise exception 'Invalid inventory batch size'; end if;
  perform pg_advisory_xact_lock(987654321::bigint);
  perform set_config('jihadforge.inventory_actor', p_actor::text, true);
  perform set_config('jihadforge.inventory_reason', trim(p_reason), true);
  if exists (select 1 from jsonb_to_recordset(p_rows) as r(variant uuid) group by r.variant having count(*) > 1)
    then raise exception 'Duplicate inventory rows'; end if;
  for row_data in select * from jsonb_to_recordset(p_rows) as r(product uuid, variant uuid, quantity integer, expected integer)
  loop
    if row_data.quantity is null or row_data.expected is null or
      public.mutate_store_variant(row_data.product::text, row_data.variant::text, 'stock',
        jsonb_build_object('quantity',row_data.quantity,'expectedQuantity',row_data.expected)) is null
      then raise exception 'Stock changed or is reserved'; end if;
    changed := changed + 1;
  end loop;
  return changed;
end;
$$;

create function public.create_store_variants(p_actor uuid, p_product uuid, p_rows jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare item jsonb; result text;
begin
  if p_actor is null or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Invalid variant batch'; end if;
  if jsonb_array_length(p_rows) not between 1 and 100 then raise exception 'Invalid variant batch size'; end if;
  perform pg_advisory_xact_lock(987654321::bigint);
  perform set_config('jihadforge.inventory_actor', p_actor::text, true);
  for item in select value from jsonb_array_elements(p_rows) loop
    result := public.mutate_store_variant(p_product::text, null, 'create', item);
    if result is null then raise exception 'Invalid variant'; end if;
  end loop;
  return result;
end;
$$;

create function public.store_inventory_overview()
returns table(product_id uuid, slug text, name text, variant_id uuid, size text, color text, sku text,
              active boolean, on_hand integer, held bigint, available bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.slug, p.name, v.id, v.size, v.color, v.sku,
    p.status = 'active' and v.active, v.inventory_quantity, r.held,
    greatest(v.inventory_quantity - r.held, 0)
  from public.product_variants v join public.products p on p.id = v.product_id
  cross join lateral (select public.active_reserved_quantity(v.id) as held offset 0) r
  order by p.name, p.id, v.color, v.size, v.id;
$$;

create function public.duplicate_store_product(p_product uuid, p_slug text)
returns text language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) > 150
    then raise exception 'Invalid product slug'; end if;
  perform pg_advisory_xact_lock(987654321::bigint);
  lock table public.product_images in share row exclusive mode;
  insert into public.products (slug,name,description,price_amount,currency,status,featured)
    select p_slug,name || ' (copy)',description,price_amount,currency,'draft',false
    from public.products where id = p_product returning id into new_id;
  if new_id is null then raise exception 'Product not found'; end if;
  insert into public.product_variants(product_id,size,color,sku,active,inventory_quantity)
    select new_id,size,color,null,active,0 from public.product_variants where product_id = p_product;
  insert into public.product_images(product_id,image_url,alt_text,position,is_featured,color,is_color_main)
    select new_id,image_url,alt_text,position,is_featured,color,is_color_main
    from public.product_images where product_id = p_product;
  return p_slug;
end;
$$;

create function public.move_store_image(p_product uuid, p_image uuid, p_direction integer)
returns void language plpgsql security definer set search_path = '' as $$
declare images uuid[]; current_index integer; next_index integer; other_image uuid;
begin
  if p_direction is null or p_direction not in (-1,1) then raise exception 'Invalid direction'; end if;
  lock table public.product_images in share row exclusive mode;
  select array_agg(id order by position, id) into images from public.product_images where product_id = p_product;
  current_index := array_position(images,p_image);
  if current_index is null then raise exception 'Image not found'; end if;
  next_index := current_index + p_direction;
  if next_index < 1 or next_index > cardinality(images) then return; end if;
  other_image := images[next_index];
  images[next_index] := p_image;
  images[current_index] := other_image;
  update public.product_images i set position = ranked.idx::integer - 1
    from unnest(images) with ordinality as ranked(id,idx) where i.id = ranked.id and i.product_id = p_product;
end;
$$;

revoke all on function public.record_inventory_adjustment(), public.save_store_inventory(uuid,text,jsonb),
 public.create_store_variants(uuid,uuid,jsonb), public.store_inventory_overview(),
 public.duplicate_store_product(uuid,text), public.move_store_image(uuid,uuid,integer)
 from public, anon, authenticated;
grant execute on function public.save_store_inventory(uuid,text,jsonb), public.create_store_variants(uuid,uuid,jsonb),
 public.store_inventory_overview(), public.duplicate_store_product(uuid,text), public.move_store_image(uuid,uuid,integer)
 to service_role;
create function public.search_store_orders(p_search text, p_status text, p_start date, p_end date, p_genuine boolean)
returns setof public.orders language sql stable security definer set search_path = '' as $$
  select o.* from public.orders o
  where (p_status is null or o.fulfillment_status = p_status)
    and (p_start is null or o.created_at >= (p_start::timestamp at time zone 'America/New_York'))
    and (p_end is null or o.created_at < ((p_end + 1)::timestamp at time zone 'America/New_York'))
    and (not p_genuine or (left(o.stripe_session_id,8) = 'cs_live_' and
      o.payment_status in ('paid','no_payment_required') and o.inventory_deducted is true))
    and (p_search is null or strpos(lower(coalesce(o.customer_name, '')), lower(p_search)) > 0
      or strpos(lower(coalesce(o.customer_email, '')), lower(p_search)) > 0
      or strpos(lower(coalesce(o.tracking_number, '')), lower(p_search)) > 0
      or o.id::text = ltrim(p_search, '#'))
  order by o.created_at desc, o.id desc;
$$;
revoke all on function public.search_store_orders(text,text,date,date,boolean) from public, anon, authenticated;
grant execute on function public.search_store_orders(text,text,date,date,boolean) to service_role;
commit;
