
import { NextResponse } from "next/server";
import Stripe from "stripe";
import { getStripeKey } from "@/lib/stripe-config";
import { isCompletedCheckout, isNoPaymentRequiredCheckout } from "@/lib/payment-status";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sessionId = new URL(request.url).searchParams.get(
    "session_id"
  );

  if (!sessionId || !sessionId.startsWith("cs_")) {
    return NextResponse.json(
      { paid: false },
      { status: 400 }
    );
  }

  const secretKey = getStripeKey();

  if (!secretKey) {
    return NextResponse.json(
      { error: "Stripe is not configured." },
      { status: 500 }
    );
  }

  try {
    const stripe = new Stripe(secretKey);

    const session = await stripe.checkout.sessions.retrieve(
      sessionId
    );

    const paid = isCompletedCheckout(session);

    return NextResponse.json(
      { paid, noPaymentRequired: isNoPaymentRequiredCheckout(session) },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch {
    console.error("Checkout verification failed.");

    return NextResponse.json(
      { paid: false },
      { status: 400 }
    );
  }
}
