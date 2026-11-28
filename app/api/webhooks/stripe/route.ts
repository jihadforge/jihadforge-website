import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { processCheckoutSession } from "@/lib/stripe-order-handler";

export const runtime = "nodejs";

import { getStripeKey } from "@/lib/stripe-config";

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

export async function POST(request: Request) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const stripeKey = getStripeKey();

  if (!webhookSecret || !stripeKey) {
    return new Response(
      "Webhook secret is not configured",
      { status: 500 }
    );
  }

  const stripe = new Stripe(stripeKey);
  const signature = request.headers.get("stripe-signature");

  if (!signature) {
    return new Response(
      "Missing Stripe signature",
      { status: 400 }
    );
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(
      await request.text(),
      signature,
      webhookSecret
    );
  } catch (error) {
    console.error(
      "Webhook signature verification failed:",
      error
    );

    return new Response(
      "Invalid Stripe signature",
      { status: 400 }
    );
  }

  if (event.livemode !== /^(sk|rk)_live_/.test(stripeKey)) {
    return new Response("Webhook mode mismatch", { status: 400 });
  }

  if (event.type === "checkout.session.completed") {
    const session =
      event.data.object as Stripe.Checkout.Session;

    return processCheckoutSession(session.id);
  }

  if (event.type === "checkout.session.expired") {
    const eventSession =
      event.data.object as Stripe.Checkout.Session;

    try {
      const session =
        await stripe.checkout.sessions.retrieve(
          eventSession.id
        );

      if (session.status !== "expired" || session.payment_status !== "unpaid") {
        return Response.json({
          received: true,
          skipped: "session not expired and unpaid",
        });
      }

      const reservationId = session.metadata?.reservationId ?? session.client_reference_id;
      const fromSnapshot = session.metadata?.reservationSnapshot === "v1" && reservationId;
      const { error } = fromSnapshot
        ? await supabaseAdmin.rpc("release_store_expired_checkout", {
            p_id: reservationId, p_session: session.id,
          })
        : await supabaseAdmin.rpc("release_checkout_reservation", {
            p_stripe_session_id: session.id,
          });

      if (error) {
        throw error;
      }

      return Response.json({ received: true });
    } catch (error) {
      console.error(
        "Reservation release failed:",
        error
      );

      return new Response(
        "Failed to release inventory reservation",
        { status: 500 }
      );
    }
  }

  return Response.json({ received: true });
}