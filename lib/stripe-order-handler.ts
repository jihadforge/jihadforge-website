import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { validOrderLines } from "@/lib/reserved-items";
import { sendOrderConfirmation } from "@/lib/order-confirmation";
import { merchantNoticeFields, notifyMerchant } from "@/lib/merchant-order-notice";

import { getStripeKey } from "@/lib/stripe-config";
import { isCompletedCheckout, isNoPaymentRequiredCheckout, isSettledPayment } from "@/lib/payment-status";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  }
);

export async function processCheckoutSession(
  sessionId: string
): Promise<Response> {
  const key = getStripeKey();
  if (!key) return new Response("Checkout is unavailable in this environment", { status: 503 });
  const stripe = new Stripe(key);

  try {
    const { data: existingOrder, error: lookupError } = await supabaseAdmin
      .from("orders")
      .select("inventory_deducted, payment_status")
      .eq("stripe_session_id", sessionId)
      .maybeSingle();

    if (lookupError) throw lookupError;

    if (existingOrder?.inventory_deducted && isSettledPayment(existingOrder.payment_status)) {
      const [confirmation] = await Promise.all([
        sendOrderConfirmation(supabaseAdmin, sessionId), notifyMerchant(supabaseAdmin, sessionId),
      ]);
      return Response.json({ received: true, processed: true, confirmation });
    }

    const session = await stripe.checkout.sessions.retrieve(
      sessionId,
      {
        expand: ["payment_intent"],
      }
    );

    if (session.status !== "complete") {
      return new Response(
        "Checkout is not complete",
        { status: 409 }
      );
    }

    if (!isCompletedCheckout(session)) {
      return new Response(
        "Payment has not been confirmed",
        { status: 409 }
      );
    }

    const reservationId =
      session.metadata?.reservationId ??
      session.client_reference_id;

    if (!reservationId) {
      throw new Error("Missing inventory reservation ID");
    }

    const lineItems = await stripe.checkout.sessions.listLineItems(
      session.id,
      {
        limit: 100,
        expand: ["data.price.product"],
      }
    );

    if (lineItems.has_more) {
      throw new Error("Checkout has too many line items");
    }

    const items = lineItems.data.map((item) => {
      const product =
  item.price?.product &&
  typeof item.price.product !== "string" &&
  !item.price.product.deleted
    ? item.price.product
    : null;

const metadata = product?.metadata ?? {};

      return {
        productId: metadata.productId ?? null,
        variantId: metadata.variantId ?? null,
        name: item.description ?? null,
        size: metadata.size ?? null,
        color: metadata.color ?? null,
        quantity: item.quantity ?? 0,
        unit_amount: item.price?.unit_amount ?? 0,
        total_amount: item.amount_total,
        discount_amount: item.amount_discount,
        currency: item.currency,
      };
    });

    const snapshot = session.metadata?.reservationSnapshot === "v1";
    if (!validOrderLines(items, snapshot)) {
      throw new Error("Invalid or duplicate checkout variants");
    }

    const { data: matches, error: matchError } = await supabaseAdmin.rpc("verify_store_reservation_items", {
      p_id: reservationId,
      p_items: items.map(({ variantId, quantity }) => ({ variant_id: variantId, quantity })),
      p_required: snapshot,
    });
    if (matchError || !matches) throw new Error("Order does not match the reservation snapshot");

    const { error: attachError } = await supabaseAdmin.rpc(
      "attach_checkout_session",
      {
        p_reservation_id: reservationId,
        p_stripe_session_id: session.id,
      }
    );

    if (attachError) {
      throw attachError;
    }

    const paymentIntent =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id ?? null;

    const customerEmail =
      session.customer_details?.email ??
      session.customer_email ??
      null;

    const currency = session.currency ?? "usd";

    const { error: orderError } = await supabaseAdmin
      .from("orders")
      .upsert(
        {
          stripe_session_id: session.id,
          ...merchantNoticeFields({ livemode: session.livemode, id: session.id, metadata: session.metadata ?? {} }),
          stripe_payment_intent_id: paymentIntent,
          customer_email: customerEmail,
          customer_name:
  session.collected_information?.shipping_details?.name ??
  session.customer_details?.name ??
  null,
          customer_phone:
            session.customer_details?.phone ?? null,
          shipping_address:
            session.collected_information?.shipping_details ??
            null,
          items,
          subtotal_amount: session.amount_subtotal ?? 0,
          discount_amount: session.total_details?.amount_discount ?? 0,
          shipping_amount:
            session.total_details?.amount_shipping ?? 0,
          tax_amount:
            session.total_details?.amount_tax ?? 0,
          total_amount: session.amount_total ?? 0,
          currency,
          payment_status: isNoPaymentRequiredCheckout(session) ? "no_payment_required" : session.payment_status,
          fulfillment_status: "pending",
        },
        {
          onConflict: "stripe_session_id",
          ignoreDuplicates: true,
        }
      );

    if (orderError) {
      throw orderError;
    }

    const { error: inventoryError } =
      await supabaseAdmin.rpc(
        "deduct_store_order_logged",
        {
          p_stripe_session_id: session.id,
        }
      );

    if (inventoryError) {
      throw inventoryError;
    }

    const [confirmation] = await Promise.all([
      sendOrderConfirmation(supabaseAdmin, sessionId), notifyMerchant(supabaseAdmin, sessionId),
    ]);

    console.log(
      "JihadForge order processed:",
      session.id
    );

    return Response.json({
      received: true,
      processed: true,
      confirmation,
    });
  } catch (error) {
    console.error(
      "Stripe order processing failed:",
      sessionId,
      error instanceof Error ? error.name : "database_error"
    );

    return new Response(
      "Order processing failed",
      { status: 500 }
    );
  }
}
