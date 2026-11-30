import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import { getStripeKey } from "@/lib/stripe-config";
import { isCompletedCheckout } from "@/lib/payment-status";
import { recoverShippingConfirmations } from "@/lib/shipping-confirmation";
import { recoverMerchantNotices } from "@/lib/merchant-order-notice";
import { recoverOrderConfirmations } from "@/lib/order-confirmation";
import { processCheckoutSession } from "@/lib/stripe-order-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;

  if (!secret) {
    return NextResponse.json(
      { error: "Recovery is not configured." },
      { status: 503 }
    );
  }

  if (
    request.headers.get("authorization") !==
    `Bearer ${secret}`
  ) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401 }
    );
  }

  try {
    const key = getStripeKey();
    if (!key) return NextResponse.json({ error: "Stripe is unavailable in this environment." }, { status: 503 });
    const stripe = new Stripe(key);

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SECRET_KEY!,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }
    );

    const { data: reservations, error } =
      await supabase.rpc(
        "get_pending_checkout_recovery",
        { p_limit: 25 }
      );

    if (error) {
      throw error;
    }

    let released = 0;
    let recovered = 0;
    let awaitingPayment = 0;
    let failures = 0;

    for (const reservation of reservations ?? []) {
      try {
        const session =
          await stripe.checkout.sessions.retrieve(
            reservation.stripe_session_id
          );

        if (session.status === "expired" && session.payment_status === "unpaid") {
          const { error: releaseError } =
            await supabase.rpc(
              "release_checkout_reservation",
              {
                p_stripe_session_id:
                  reservation.stripe_session_id,
              }
            );

          if (releaseError) {
            throw releaseError;
          }

          released++;
          continue;
        }

        if (isCompletedCheckout(session)) {
          const result = await processCheckoutSession(
            session.id
          );

          if (!result.ok) {
            throw new Error(
              `Order recovery returned HTTP ${result.status}`
            );
          }

          recovered++;
          continue;
        }

        awaitingPayment++;
      } catch (itemError) {
        failures++;

        console.error(
          "Reservation recovery failed:",
          reservation.stripe_session_id,
          itemError
        );
      }
    }

    const { data: abandoned, error: abandonedError } = await supabase.rpc("recover_unstarted_store_reservations");
    if (abandonedError || typeof abandoned !== "number") failures++;
    const abandonedReleased = typeof abandoned === "number" ? abandoned : 0;

    const [confirmations, shipping, merchant] = await Promise.all([
      recoverOrderConfirmations(supabase),
      recoverShippingConfirmations(supabase),
      recoverMerchantNotices(supabase),
    ]);
    failures += confirmations.failures + shipping.failures;

    return NextResponse.json(
      {
        confirmationsRecovered: confirmations.recovered,
        shippingConfirmationsRecovered: shipping.recovered,
        merchant,
        checked: reservations?.length ?? 0,
        released,
        abandonedReleased,
        recovered,
        awaitingPayment,
        failures,
      },
      { status: failures > 0 ? 500 : 200 }
    );
  } catch (error) {
    console.error(
      "Inventory recovery failed:",
      error
    );

    return NextResponse.json(
      { error: "Inventory recovery failed." },
      { status: 500 }
    );
  }
}
