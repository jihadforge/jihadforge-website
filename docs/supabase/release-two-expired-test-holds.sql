-- One-time operation for the two explicitly approved production holds.
-- Run only after a fresh read-only verification of both sessions in Stripe.
begin;
select pg_advisory_xact_lock(987654321::bigint);

do $$
declare
  target record;
  hold public.inventory_reservations%rowtype;
  variant_id uuid;
  expected_variant_id uuid;
  on_hand integer;
  pending_units bigint;
  sessions text[] := '{}';
begin
  for target in
    select * from (values
      ('e3436298', 'R5mXeWuh', timestamptz '2026-11-23 22:33:50+00'),
      ('6fd4ea72', 'jBteU7aC', timestamptz '2026-11-23 22:35:22+00')
    ) as targets(hold_suffix, session_suffix, expected_expiry)
  loop
    select * into strict hold
    from public.inventory_reservations r
    where right(r.id::text, 8) = target.hold_suffix
    for update;

    if left(hold.stripe_session_id, 8) is distinct from 'cs_test_'
      or right(hold.stripe_session_id, 8) is distinct from target.session_suffix
      or hold.status is distinct from 'pending'
      or hold.expires_at is distinct from target.expected_expiry
      or hold.expires_at >= clock_timestamp()
      or hold.confirmed_at is not null or hold.released_at is not null
      or exists (select 1 from public.orders o where o.stripe_session_id = hold.stripe_session_id)
    then
      raise exception 'Hold % changed; release aborted', target.hold_suffix;
    end if;

    select v.id, v.inventory_quantity into strict variant_id, on_hand
    from public.inventory_reservation_items i
    join public.product_variants v on v.id = i.variant_id
    join public.products p on p.id = v.product_id
    where i.reservation_id = hold.id and i.quantity = 1
      and p.slug = 'awrah-forge-shorts' and v.size = 'M' and v.color = 'Black' and v.active
    for update of v;
    if (select count(*) from public.inventory_reservation_items i where i.reservation_id = hold.id) <> 1
      or on_hand is distinct from 6
      or (expected_variant_id is not null and variant_id <> expected_variant_id)
    then
      raise exception 'Reserved variant or stock changed; release aborted';
    end if;
    expected_variant_id := variant_id;
    sessions := array_append(sessions, hold.stripe_session_id);
  end loop;

  pending_units := public.active_reserved_quantity(expected_variant_id);
  if pending_units is distinct from 2 then
    raise exception 'Availability changed before release; release aborted';
  end if;

  for target in select unnest(sessions) as session_id loop
    perform public.release_checkout_reservation(target.session_id);
  end loop;

  if (select count(*) from public.inventory_reservations r
      where r.stripe_session_id = any(sessions) and r.status = 'released' and r.released_at is not null) <> 2
    or exists (select 1 from public.orders o where o.stripe_session_id = any(sessions))
    or (select inventory_quantity from public.product_variants where id = expected_variant_id) is distinct from 6
    or public.active_reserved_quantity(expected_variant_id) is distinct from 0
  then
    raise exception 'Post-release checks failed; transaction rolled back';
  end if;
end;
$$;

commit;
