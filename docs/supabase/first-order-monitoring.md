# First genuine production order

Use the live Stripe, Vercel Production, Supabase Production, and Resend dashboards. This is a manual read-only check. It requires dashboard access and an operator watching the first genuine sale after reopening. It requires no deployment, provider configuration change, replay, or test purchase.

## Before reopening

- Record the reopening time in UTC and save a private stock baseline by variant ID. The November 29 baseline was 95 shorts across 16 variants, with zero pending reservations. Refresh the baseline if stock changes. Avoid posting session IDs, payment IDs, addresses, or screenshots in shared reports.
- Confirm the existing NY registration is active in Stripe when collection is required, and that the business and ship-from locations match the owner's records. Use the existing registration.
- Open Stripe live Events, Vercel Production Runtime Logs, Supabase SQL Editor, and Resend Emails while the checkout pause remains in effect. Assign an operator to check records promptly after the first sale so short log retention does not hide errors.

## Correlate the order

1. In Stripe live Events, find the first genuine `checkout.session.completed` after reopening. Require `livemode=true`, `status=complete`, merchandise from the public catalog, and matching store and reservation metadata. Exclude test sessions, archived test merchandise, historical orders, and unpaid or expired sessions. For a positive total, confirm `payment_status=paid` and a succeeded PaymentIntent for the matching amount and currency. For a genuine zero-total order, require `payment_status=no_payment_required` and total zero. Record the Checkout Session ID privately. In the live destination's Event deliveries, confirm the exact event reached `/api/webhooks/stripe` and received HTTP 200. Check the matching Vercel webhook logs for processing errors. A webhook acknowledgment alone does not prove fulfillment.
2. Run the read-only aggregate query below for that one session. Expect one order, the matching payment reference, `inventory_deducted=true`, and one confirmed reservation. Compare Stripe's subtotal minus discount plus shipping and tax with Stripe's total and each corresponding order amount. For the first sale, compare purchased and reserved quantities by variant in the private dashboards. Compare on-hand stock with the baseline minus purchased quantities, accounting for any concurrent orders or admin stock changes. The deduction flag and confirmed reservation show the guarded deduction committed. Without a clean baseline or a full accounting of concurrent changes, report the exact stock delta as unverified.
3. Check order confirmation in Resend Emails. Privately match the subject `Your JihadForge order is confirmed`, recipient and order time. Record only the outcome in the shared report. `confirmation_email_sent_at` indicates acceptance by Resend. Report **delivered** only if the matching Resend event says Delivered, meaning the recipient's mail server accepted it. If missing, delayed, bounced, or ambiguous, record that status and check webhook and scheduled recovery logs. Do not resend or replay during monitoring. Check shipping delivery separately once actual tracking is entered through the normal fulfillment process.
4. If the payment has settled and the order, reservation, or stock disagrees, escalate to the owner immediately with redacted evidence. Check the Stripe destination retry state and Vercel errors. Obtain separate approval before any corrective action. If email remains unresolved, check Resend before authorizing any resend. Automatic email retries intentionally stop at the 23-hour claim deadline.

```sql
begin read only;

with target as (select 'REPLACE_WITH_VERIFIED_LIVE_SESSION_ID'::text as session_id)
select
  (select count(*) from public.orders o where o.stripe_session_id = t.session_id) as order_count,
  (select count(*) from public.inventory_reservations r where r.stripe_session_id = t.session_id) as reservation_count,
  o.payment_status,
  (o.stripe_payment_intent_id is not null) as has_payment_reference,
  o.inventory_deducted,
  r.status as reservation_status,
  o.currency, o.subtotal_amount, o.discount_amount, o.shipping_amount, o.tax_amount, o.total_amount,
  (o.confirmation_email_sent_at is not null) as provider_acceptance_recorded
from target t
left join public.orders o on o.stripe_session_id = t.session_id
left join public.inventory_reservations r on r.stripe_session_id = t.session_id
where t.session_id ~ '^cs_live_[A-Za-z0-9]+$';

rollback;
```

Open the order privately to compare the exact PaymentIntent ID where applicable. This query intentionally omits identifiers, addresses, emails and order item JSON from its result. Validate the session in Stripe first since a live prefix alone cannot identify a genuine sale. Report payment, webhook, order, inventory and provider delivery separately.

There is no automated cross-provider alert. The released application does not retain the Resend message ID or consume provider delivery events. Automated delivery correlation would require an approved release and provider setup. The dashboard workflow above can run on the current release.
