-- Read-only post-migration inspection. Review every result before enabling checkout.
begin read only;

select c.relname, c.relrowsecurity,
       has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE') as anon_access,
       has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE') as authenticated_access
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('store_checkout_attempt','store_checkout_rate','store_reservation_snapshot');

select p.oid::regprocedure as signature, p.prosecdef, p.proconfig,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_exec,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_exec,
       has_function_privilege('service_role',p.oid,'EXECUTE') as service_exec
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in (
  'mutate_store_variant','reserve_store_checkout','start_store_reservation',
  'verify_store_reservation_items','recover_unstarted_store_reservations',
  'release_store_expired_checkout','begin_store_checkout','finish_store_checkout',
  'queue_store_shipment','update_store_product_image','register_store_product_image',
  'prevent_duplicate_order_variants','deduct_order_inventory','release_checkout_reservation',
  'active_reserved_quantity','attach_checkout_session','cancel_unattached_reservation',
  'check_order_duplicate_variants','confirm_checkout_reservation','get_expired_pending_reservations',
  'get_pending_checkout_recovery','pending_reserved_by_others','reserve_checkout_inventory'
)
order by p.proname;

select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'orders' and column_name in
 ('stripe_session_id','stripe_payment_intent_id','payment_status','discount_amount',
  'shipping_email_payload','shipping_email_retry_until','shipping_email_sent_at')
order by column_name;

select t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) as definition
from pg_trigger t where t.tgrelid = 'public.orders'::regclass and not t.tgisinternal;

-- Counts only. Existing normalized collisions are retained for manual review.
select count(*) as normalized_collision_groups from (
  select product_id, upper(trim(size)),
         replace(lower(trim(color)), 'grey', 'gray')
  from public.product_variants group by 1,2,3 having count(*) > 1
) conflicts;

-- Outstanding unattached states and confirmed stock invariants. Counts only.
select coalesce(s.state, 'legacy') as checkout_state, count(*) as holds
from public.inventory_reservations r left join public.store_reservation_snapshot s on s.reservation_id = r.id
where r.status = 'pending' and r.stripe_session_id is null
group by 1 order by 1;

select count(*) as variants_with_pending_reservations_above_stock
from public.product_variants v
join (
  select i.variant_id, sum(i.quantity) as reserved
  from public.inventory_reservation_items i
  join public.inventory_reservations r on r.id = i.reservation_id
  where r.status = 'pending' group by i.variant_id
) pending on pending.variant_id = v.id
where pending.reserved > v.inventory_quantity;

select count(*) as deducted_orders_without_settled_payment
from public.orders where inventory_deducted is true
  and (payment_status = 'paid' or (payment_status = 'no_payment_required' and total_amount = 0)) is not true;

rollback;
