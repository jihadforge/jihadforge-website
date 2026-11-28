-- REVIEW AND STAGE BEFORE PRODUCTION. Existing rows and installed signatures are preserved.
begin;

alter table public.orders
  add column if not exists discount_amount integer check (discount_amount >= 0),
  add column if not exists shipping_email_payload jsonb,
  add column if not exists shipping_email_retry_until timestamptz,
  add column if not exists shipping_email_sent_at timestamptz;

create table public.store_checkout_rate (
  bucket text primary key check (length(bucket) = 64),
  window_started_at timestamptz not null,
  count integer not null check (count between 1 and 8)
);

create table public.store_checkout_attempt (
  attempt text primary key check (length(attempt) = 64),
  owner uuid not null,
  state text not null check (state in ('pending', 'ready', 'failed')),
  session_id text,
  expires_at timestamptz not null
);
create index store_checkout_attempt_expires_idx on public.store_checkout_attempt (expires_at);

alter table public.store_checkout_rate enable row level security;
alter table public.store_checkout_attempt enable row level security;
revoke all on public.store_checkout_rate, public.store_checkout_attempt
  from public, anon, authenticated;

-- Transaction-scoped locks serialize checkout attempts across application instances.
create function public.begin_store_checkout(p_attempt text, p_bucket text, p_owner uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_existing public.store_checkout_attempt%rowtype;
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('jf:bucket:' || p_bucket, 0));
  perform pg_advisory_xact_lock(hashtextextended('jf:attempt:' || p_attempt, 1));

  select * into v_existing from public.store_checkout_attempt where attempt = p_attempt;
  if found and v_existing.expires_at > v_now and v_existing.state <> 'failed' then
    return jsonb_build_object('state', v_existing.state, 'session_id', v_existing.session_id);
  end if;

  insert into public.store_checkout_rate as rate (bucket, window_started_at, count)
  values (p_bucket, v_now, 1)
  on conflict (bucket) do update set
    count = case when rate.window_started_at <= v_now - interval '10 minutes'
      then 1 else rate.count + 1 end,
    window_started_at = case when rate.window_started_at <= v_now - interval '10 minutes'
      then v_now else rate.window_started_at end
  where rate.window_started_at <= v_now - interval '10 minutes' or rate.count < 8
  returning count into v_count;

  if v_count is null then return jsonb_build_object('state', 'limited'); end if;

  insert into public.store_checkout_attempt (attempt, owner, state, session_id, expires_at)
  values (p_attempt, p_owner, 'pending', null, v_now + interval '75 minutes')
  on conflict (attempt) do update set
    owner = excluded.owner, state = excluded.state,
    session_id = null, expires_at = excluded.expires_at;

  return jsonb_build_object('state', 'claimed');
end;
$$;

create function public.finish_store_checkout(p_attempt text, p_owner uuid, p_session text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.store_checkout_attempt
  set state = case when p_session is null then 'failed' else 'ready' end,
      session_id = p_session
  where attempt = p_attempt and owner = p_owner and state = 'pending';
  return found;
end;
$$;

-- Shipping notification data is captured when tracking is saved. Once a send
-- is attempted it is immutable, so retries use the original Resend payload.
create function public.queue_store_shipment(p_id text, p_carrier text, p_tracking text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_id public.orders.id%type := p_id;
begin
  if p_carrier not in ('USPS', 'UPS', 'FedEx', 'DHL', 'Other')
     or p_tracking !~ '^[A-Za-z0-9][A-Za-z0-9 -]{2,79}$' then
    return false;
  end if;
  update public.orders
  set shipping_carrier = p_carrier,
      tracking_number = p_tracking,
      fulfillment_status = case when fulfillment_status = 'delivered'
        then fulfillment_status else 'shipped' end,
      shipping_email_payload = case
        when shipping_email_retry_until is null and shipping_email_sent_at is null
             and nullif(trim(customer_email), '') is not null
        then jsonb_build_object('carrier', p_carrier, 'tracking', p_tracking, 'recipient', customer_email)
        else shipping_email_payload end
  where id = v_id and inventory_deducted is true
    and payment_status::text in ('paid', 'no_payment_required')
    and fulfillment_status::text in ('pending', 'shipped', 'delivered')
    and (shipping_email_retry_until is null or shipping_email_sent_at is not null
         or (shipping_carrier = p_carrier and tracking_number = p_tracking));
  return found;
end;
$$;

-- Serialize gallery edits for one product and make featured/main swaps atomic.
create function public.update_store_product_image(
  p_product text, p_image text, p_set_featured boolean, p_color text, p_color_main boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_product public.products.id%type := p_product;
  v_image public.product_images.id%type := p_image;
begin
  perform 1 from public.products where id = v_product for update;
  if not found then return false; end if;
  perform 1 from public.product_images
    where id = v_image and product_id = v_product for update;
  if not found then return false; end if;

  if p_set_featured then
    update public.product_images set is_featured = false
      where product_id = v_product and is_featured and id <> v_image;
    update public.product_images set is_featured = true
      where product_id = v_product and id = v_image;
  else
    if p_color is not null and not exists (
      select 1 from public.product_variants
      where product_id = v_product and color = p_color
    ) then return false; end if;
    if p_color_main and p_color is not null then
      update public.product_images set is_color_main = false
        where product_id = v_product and lower(trim(color)) = lower(trim(p_color))
          and is_color_main and id <> v_image;
    end if;
    update public.product_images set color = p_color,
      is_color_main = p_color is not null and p_color_main
      where product_id = v_product and id = v_image;
  end if;
  return true;
end;
$$;

create function public.register_store_product_image(p_product text, p_url text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_product public.products.id%type := p_product;
  v_position integer;
begin
  perform 1 from public.products where id = v_product for update;
  if not found then return false; end if;
  if exists (
    select 1 from public.product_images where product_id = v_product and image_url = p_url
  ) then return true; end if;
  select max(position) into v_position from public.product_images where product_id = v_product;
  insert into public.product_images(product_id, image_url, position, is_featured)
  values(v_product, p_url, coalesce(v_position + 1, 0), v_position is null);
  return true;
end;
$$;

revoke all on function public.begin_store_checkout(text, text, uuid),
  public.finish_store_checkout(text, uuid, text),
  public.queue_store_shipment(text, text, text),
  public.update_store_product_image(text, text, boolean, text, boolean),
  public.register_store_product_image(text, text)
from public, anon, authenticated;
grant execute on function public.begin_store_checkout(text, text, uuid),
  public.finish_store_checkout(text, uuid, text),
  public.queue_store_shipment(text, text, text),
  public.update_store_product_image(text, text, boolean, text, boolean),
  public.register_store_product_image(text, text)
to service_role;


-- Match the advisory lock used by the installed reservation functions.
create function public.mutate_store_variant(
  p_product text, p_variant text, p_action text, p_fields jsonb
) returns text language plpgsql security definer set search_path = '' as $$
declare
  product_key public.products.id%type := p_product;
  variant_key public.product_variants.id%type := p_variant;
  variant public.product_variants%rowtype;
  product_slug text;
  new_size text := upper(trim(p_fields->>'size'));
  new_color text := trim(p_fields->>'color');
  new_sku text := nullif(trim(p_fields->>'sku'), '');
  new_active boolean := (p_fields->>'active')::boolean;
  new_quantity integer := (p_fields->>'quantity')::integer;
  reserved bigint;
begin
  perform pg_advisory_xact_lock(987654321::bigint);
  select slug into product_slug from public.products where id = product_key;
  if not found or char_length(coalesce(new_sku, '')) > 100 then return null; end if;

  if p_action = 'create' then
    if new_quantity is null or new_quantity < 0 or
       coalesce(char_length(new_size), 0) not between 1 and 100 or
       coalesce(char_length(new_color), 0) not between 1 and 100 then return null; end if;
    if exists (
      select 1 from public.product_variants v
      where v.product_id = product_key and upper(trim(v.size)) = new_size
        and replace(lower(trim(v.color)), 'grey', 'gray')
          = replace(lower(new_color), 'grey', 'gray')
    ) then raise unique_violation using message = 'Normalized variant already exists'; end if;
    insert into public.product_variants(product_id,size,color,sku,active,inventory_quantity)
      values(product_key,new_size,new_color,new_sku,true,new_quantity);
    return product_slug;
  end if;

  select * into variant from public.product_variants
    where id = variant_key and product_id = product_key for update;
  if not found then return null; end if;
  reserved := public.active_reserved_quantity(p_variant_id => variant_key);
  if reserved is null or reserved < 0 then return null; end if;

  if p_action = 'stock' then
    if new_quantity is null or new_quantity < reserved or
       variant.inventory_quantity is distinct from (p_fields->>'expectedQuantity')::integer then
      return null;
    end if;
    update public.product_variants set inventory_quantity = new_quantity where id = variant_key;
  elsif p_action = 'edit' then
    if new_active is null or variant.sku is distinct from (p_fields->>'previousSku') or
       variant.active is distinct from (p_fields->>'previousActive')::boolean or
       (variant.active and not new_active and reserved > 0) then return null; end if;
    update public.product_variants set sku = new_sku, active = new_active where id = variant_key;
  else return null;
  end if;
  return product_slug;
end;
$$;

-- An app-owned snapshot of exactly the items sent to the reservation RPC.
-- Only prepared rows can be automatically abandoned. Once Stripe creation is
-- authorized, an absent session ID is ambiguous and requires reconciliation.
create table public.store_reservation_snapshot (
  reservation_id uuid primary key,
  owner uuid not null,
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  state text not null check (state in ('prepared','started','recovered')),
  created_at timestamptz not null default clock_timestamp()
);
alter table public.store_reservation_snapshot enable row level security;
revoke all on public.store_reservation_snapshot from public, anon, authenticated;

create function public.reserve_store_checkout(p_items jsonb, p_expires_at timestamptz, p_owner uuid)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare v_reservation_id uuid;
begin
  perform pg_advisory_xact_lock(987654321::bigint);
  v_reservation_id := public.reserve_checkout_inventory(p_items, p_expires_at);
  insert into public.store_reservation_snapshot(reservation_id,owner,items,state)
  select v_reservation_id, p_owner,
    jsonb_agg(jsonb_build_object('variant_id', ri.variant_id::text, 'quantity', ri.quantity)), 'prepared'
  from public.inventory_reservation_items ri where ri.reservation_id = v_reservation_id;
  return v_reservation_id;
end;
$function$;

create function public.start_store_reservation(p_id text, p_owner uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(987654321::bigint);
  update public.store_reservation_snapshot set state = 'started'
  where reservation_id = p_id::uuid and owner = p_owner and state = 'prepared'
    and exists (select 1 from public.inventory_reservations r where r.id = p_id::uuid
      and r.status = 'pending' and r.stripe_session_id is null and r.expires_at > clock_timestamp());
  return found;
end;
$$;

create function public.verify_store_reservation_items(p_id text, p_items jsonb, p_required boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare snapshot public.store_reservation_snapshot%rowtype;
begin
  select * into snapshot from public.store_reservation_snapshot where reservation_id = p_id::uuid;
  if not found then return p_required is false; end if;
  if snapshot.state <> 'started' or jsonb_typeof(p_items) is distinct from 'array' then return false; end if;
  -- Array sorting retains duplicates for exact equality, unlike JSON containment.
  return (select jsonb_agg(entry order by entry) from jsonb_array_elements(snapshot.items) as t(entry))
      is not distinct from
         (select jsonb_agg(entry order by entry) from jsonb_array_elements(p_items) as t(entry));
end;
$$;

create function public.recover_unstarted_store_reservations()
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  entry record;
  released_count integer := 0;
begin
  perform pg_advisory_xact_lock(987654321::bigint);
  for entry in select s.reservation_id from public.store_reservation_snapshot s
    join public.inventory_reservations r on r.id = s.reservation_id
    where s.state = 'prepared' and r.status = 'pending' and r.stripe_session_id is null
      and s.created_at < clock_timestamp() - interval '5 minutes'
    order by s.created_at limit 25
  loop
    perform public.cancel_unattached_reservation(entry.reservation_id::uuid);
    update public.store_reservation_snapshot set state = 'recovered'
      where reservation_id = entry.reservation_id;
    released_count := released_count + 1;
  end loop;
  return released_count;
end;
$function$;

revoke all on function public.mutate_store_variant(text,text,text,jsonb),
  public.reserve_store_checkout(jsonb,timestamptz,uuid), public.start_store_reservation(text,uuid),
  public.verify_store_reservation_items(text,jsonb,boolean), public.recover_unstarted_store_reservations() from public, anon, authenticated;
grant execute on function public.mutate_store_variant(text,text,text,jsonb),
  public.reserve_store_checkout(jsonb,timestamptz,uuid), public.start_store_reservation(text,uuid),
  public.verify_store_reservation_items(text,jsonb,boolean), public.recover_unstarted_store_reservations() to service_role;

-- Revoking execution from callers does not remove the installed trigger.
do $$
declare trigger_fn regprocedure;
begin
  for trigger_fn in
    select distinct t.tgfoid::regprocedure from pg_trigger t
    join pg_proc p on p.oid = t.tgfoid
    where t.tgrelid = 'public.orders'::regclass and not t.tgisinternal
      and p.proname = 'prevent_duplicate_order_variants'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', trigger_fn);
  end loop;
end;
$$;


-- Existing signatures remain stable for in-flight checkouts and webhook retries.
create or replace function public.deduct_order_inventory(p_stripe_session_id text)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  order_row public.orders%rowtype;
  reservation public.inventory_reservations%rowtype;
  item jsonb;
  variant_key uuid;
  candidates uuid[];
  quantity integer;
  expected jsonb;
  actual jsonb := '{}'::jsonb;
  reserved_count bigint;
  distinct_count bigint;
  line record;
begin
  perform pg_advisory_xact_lock(987654321::bigint);
  select * into order_row from public.orders
    where stripe_session_id = p_stripe_session_id for update;
  if not found then raise exception 'Order not found'; end if;
  if order_row.inventory_deducted is true then return; end if;
  if (order_row.payment_status = 'paid' or
      (order_row.payment_status = 'no_payment_required' and order_row.total_amount = 0))
      is not true then raise exception 'Order is not settled'; end if;

  select * into reservation from public.inventory_reservations
    where stripe_session_id = p_stripe_session_id for update;
  if not found or reservation.status is distinct from 'pending' then
    raise exception 'Valid pending reservation not found';
  end if;
  if jsonb_typeof(order_row.items) is distinct from 'array' then
    raise exception 'Invalid order items';
  end if;
  if jsonb_array_length(order_row.items) = 0 then raise exception 'Empty order'; end if;
  if exists (
    select 1 from jsonb_array_elements(order_row.items) i
    group by i->>'productId', lower(trim(i->>'size')), replace(lower(trim(i->>'color')), 'grey', 'gray')
    having count(*) > 1
  ) then raise exception 'Duplicate normalized order variants'; end if;

  select jsonb_object_agg(ri.variant_id::text, ri.quantity),
         count(*), count(distinct ri.variant_id)
    into expected, reserved_count, distinct_count
    from public.inventory_reservation_items ri where ri.reservation_id = reservation.id;
  if reserved_count = 0 or reserved_count <> distinct_count then
    raise exception 'Invalid reservation lines';
  end if;

  for item in select value from jsonb_array_elements(order_row.items) loop
    if nullif(trim(item->>'productId'), '') is null or
       nullif(trim(item->>'size'), '') is null or nullif(trim(item->>'color'), '') is null or
       coalesce(item->>'quantity', '') !~ '^[1-9][0-9]*$' then
      raise exception 'Invalid order item';
    end if;
    quantity := (item->>'quantity')::integer;

    if item->>'variantId' is not null then
      variant_key := (item->>'variantId')::uuid;
      -- Stable IDs are authoritative, but must belong to the stated product.
      if not exists (
        select 1 from public.product_variants v join public.products p on p.id = v.product_id
        where v.id = variant_key and p.slug = trim(item->>'productId')
      ) then raise exception 'Order variant does not belong to its product'; end if;
    else
      -- Resolve legacy labels only within the original reservation.
      select array_agg(v.id) into candidates
      from public.inventory_reservation_items ri
      join public.product_variants v on v.id = ri.variant_id
      join public.products p on p.id = v.product_id
      where ri.reservation_id = reservation.id and p.slug = trim(item->>'productId')
        and lower(trim(v.size)) = lower(trim(item->>'size'))
        and replace(lower(trim(v.color)), 'grey', 'gray')
          = replace(lower(trim(item->>'color')), 'grey', 'gray');
      if coalesce(cardinality(candidates), 0) <> 1 then
        raise exception 'Legacy variant missing or ambiguous within reservation';
      end if;
      variant_key := candidates[1];
    end if;

    if actual ? variant_key::text then raise exception 'Duplicate reserved variant in order'; end if;
    actual := actual || jsonb_build_object(variant_key::text, quantity);
  end loop;

  if actual is distinct from expected then raise exception 'Order does not match reserved inventory'; end if;

  for line in select ri.variant_id, ri.quantity from public.inventory_reservation_items ri
    where ri.reservation_id = reservation.id order by ri.variant_id
  loop
    update public.product_variants
    set inventory_quantity = inventory_quantity - line.quantity
    where id = line.variant_id and line.quantity > 0
      and inventory_quantity - public.pending_reserved_by_others(line.variant_id, reservation.id) >= line.quantity;
    if not found then raise exception 'Insufficient inventory after other reservations'; end if;
  end loop;

  update public.orders set inventory_deducted = true where stripe_session_id = p_stripe_session_id;
  update public.inventory_reservations set status = 'confirmed',
    confirmed_at = coalesce(confirmed_at, now()) where id = reservation.id;
end;
$function$;

create or replace function public.release_checkout_reservation(p_stripe_session_id text)
returns void language plpgsql security definer set search_path = '' as $function$
begin
  perform pg_advisory_xact_lock(987654321::bigint);
  if exists (
    select 1 from public.orders where stripe_session_id = p_stripe_session_id
      and (inventory_deducted is true or payment_status in ('paid','no_payment_required'))
  ) then return; end if;
  update public.inventory_reservations set status = 'released', released_at = coalesce(released_at, now())
    where stripe_session_id = p_stripe_session_id and status = 'pending';
end;
$function$;

-- The service handler calls this only after retrieving an expired, unpaid
-- Stripe session. It also reconciles an attachment lost after session creation.
create function public.release_store_expired_checkout(p_id uuid, p_session text)
returns void language plpgsql security definer set search_path = '' as $function$
begin
  perform pg_advisory_xact_lock(987654321::bigint);
  if exists (
    select 1 from public.store_reservation_snapshot s
    join public.inventory_reservations r on r.id = s.reservation_id
    where s.reservation_id = p_id and s.state = 'started'
      and r.status = 'pending' and r.stripe_session_id is null
  ) then
    perform public.attach_checkout_session(p_id, p_session);
  end if;
  perform public.release_checkout_reservation(p_session);
end;
$function$;

revoke all on function public.deduct_order_inventory(text), public.release_checkout_reservation(text),
  public.release_store_expired_checkout(uuid,text) from public, anon, authenticated;
grant execute on function public.deduct_order_inventory(text), public.release_checkout_reservation(text),
  public.release_store_expired_checkout(uuid,text) to service_role;

-- Preserve the installed service-only contract even when a fresh Supabase
-- project has different default ACLs on functions.
revoke all on function public.active_reserved_quantity(uuid),
  public.attach_checkout_session(uuid,text), public.cancel_unattached_reservation(uuid),
  public.check_order_duplicate_variants(text), public.confirm_checkout_reservation(text),
  public.get_expired_pending_reservations(integer), public.get_pending_checkout_recovery(integer),
  public.pending_reserved_by_others(uuid,uuid), public.reserve_checkout_inventory(jsonb,timestamptz)
from public, anon, authenticated;
grant execute on function public.active_reserved_quantity(uuid),
  public.attach_checkout_session(uuid,text), public.cancel_unattached_reservation(uuid),
  public.check_order_duplicate_variants(text), public.confirm_checkout_reservation(text),
  public.get_expired_pending_reservations(integer), public.get_pending_checkout_recovery(integer),
  public.pending_reserved_by_others(uuid,uuid), public.reserve_checkout_inventory(jsonb,timestamptz)
to service_role;

commit;
