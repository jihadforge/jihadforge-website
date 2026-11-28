import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { findProductVariant, usShippingAmount } from "@/lib/storefront-product";
import { validOrderLines } from "@/lib/reserved-items";
import { getCheckoutOrigin, getStripeKey } from "@/lib/stripe-config";

export const runtime = "nodejs";

type CartItem = { productId: string; size: string; color: string; quantity: number };

function validItem(item: CartItem) {
  return item && typeof item.productId === "string" && item.productId.trim() &&
    item.productId.length <= 200 && typeof item.size === "string" && item.size.trim() &&
    item.size.length <= 100 && typeof item.color === "string" && item.color.trim() &&
    item.color.length <= 100 && Number.isInteger(item.quantity) &&
    item.quantity >= 1 && item.quantity <= 10;
}

function reject(error: string, status: number, retryAfter?: number) {
  return NextResponse.json({ error }, {
    status,
    headers: retryAfter ? { "Retry-After": String(retryAfter) } : undefined,
  });
}

export async function POST(request: Request) {
  const stripeKey = getStripeKey();
  const siteUrl = stripeKey && getCheckoutOrigin(stripeKey);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  const hashKey = process.env.CRON_SECRET;
  if (!stripeKey || !siteUrl || !url || !key || !hashKey) {
    return reject("Checkout is unavailable in this environment.", 503);
  }

  const ip = process.env.VERCEL === "1"
    ? request.headers.get("x-vercel-forwarded-for")?.trim() ?? ""
    : "127.0.0.1";
  if (!isIP(ip)) return reject("Unable to verify checkout request.", 503);

  const rawBody = await request.text().catch(() => "");
  if (rawBody.length > 32_768) return reject("Checkout request is too large.", 413);
  let body: { items?: CartItem[]; email?: string; attemptId?: string } | null;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return reject("Invalid checkout request.", 400);
  }

  if (!body || !Array.isArray(body.items) || !body.items.length ||
      body.items.length > 100 || !body.items.every(validItem) ||
      typeof body.attemptId !== "string" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.attemptId)) {
    return reject("One or more cart items are invalid.", 400);
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return reject("Enter a valid email address.", 400);
  }

  const canonicalItems = body.items.map(({ productId, size, color, quantity }) =>
    JSON.stringify([productId, size, color, quantity])
  ).sort();
  const digest = (value: string) => createHmac("sha256", hashKey).update(value).digest("hex");
  const attempt = digest(JSON.stringify([body.attemptId, canonicalItems, email.toLowerCase()]));
  const owner = randomUUID();
  const stripe = new Stripe(stripeKey);
  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.rpc("begin_store_checkout", {
    p_attempt: attempt,
    p_bucket: digest("checkout:" + ip),
    p_owner: owner,
  });
  if (error || !data) {
    console.error("Checkout request guard failed:", error?.code);
    return reject("Checkout is temporarily unavailable.", 503);
  }
  if (data.state === "limited") return reject("Too many checkout attempts. Try again shortly.", 429, 600);
  if (data.state === "pending") return reject("This checkout is already being prepared. Try again shortly.", 409, 5);

  if (data.state === "ready" && typeof data.session_id === "string") {
    try {
      const session = await stripe.checkout.sessions.retrieve(data.session_id);
      if (session.status === "open" && session.url) {
        return NextResponse.json({ url: session.url, sessionId: session.id });
      }
      return reject("This checkout has closed. Refresh checkout to start a new session.", 409);
    } catch {
      return reject("Unable to retrieve checkout. Please try again.", 503);
    }
  }
  if (data.state !== "claimed") return reject("Checkout is temporarily unavailable.", 503);

  let reservationId: string | null = null;
  let stripeSessionId: string | null = null;
  let completed = false;
  let safeToRetry = true;

  try {
    const { data: products, error: productError } = await supabase.from("products")
      .select("slug, name, price_amount, currency, product_variants(id, size, color, active)")
      .in("slug", [...new Set(body.items.map((item) => item.productId))])
      .eq("status", "active");
    if (productError) throw productError;

    const bySlug = new Map(products?.map((product) => [product.slug, product]));
    const quantities = new Map<string, number>();
    const identities: Parameters<typeof validOrderLines>[0] = [];
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];

    for (const item of body.items) {
      const product = bySlug.get(item.productId);
      if (!product) return reject("A product in your cart is no longer available.", 409);
      if (product.currency.toLowerCase() !== "usd") {
        return reject("U.S. checkout currently supports USD products only.", 409);
      }
      const variant = findProductVariant(product.product_variants.filter((entry) => entry.active), item);
      if (!variant) return reject("A size or color in your cart is no longer available.", 409);
      if (quantities.has(variant.id)) return reject("Duplicate size and color found in cart.", 400);

      quantities.set(variant.id, item.quantity);
      identities.push({ productId: product.slug, variantId: String(variant.id), size: variant.size, color: variant.color, quantity: item.quantity });
      lineItems.push({
        price_data: {
          currency: "usd",
          unit_amount: product.price_amount,
          tax_behavior: "exclusive",
          product_data: {
            name: product.name,
            description: "Size: " + variant.size + " | Color: " + variant.color,
            tax_code: "txcd_30011000",
            metadata: { productId: product.slug, variantId: String(variant.id), size: variant.size, color: variant.color },
          },
        },
        quantity: item.quantity,
      });
    }

    if (!validOrderLines(identities, true)) return reject("Duplicate or invalid cart variants.", 400);
    const checkoutExpiresAt = Math.floor(Date.now() / 1000) + 35 * 60;
    safeToRetry = false;
    const { data: reservedId, error: reservationError } = await supabase.rpc("reserve_store_checkout", {
      p_owner: owner,
      p_items: [...quantities].map(([variant_id, quantity]) => ({ variant_id, quantity })),
      p_expires_at: new Date((checkoutExpiresAt + 30 * 60) * 1000).toISOString(),
    });

    if (reservationError || !reservedId) {
      safeToRetry = !reservationError;
      if (reservationError) console.error("Checkout reservation failed:", reservationError.code);
      return reject("One or more items are no longer available in that quantity.", 409);
    }
    reservationId = reservedId;
    safeToRetry = true;
    const { data: started, error: startError } = await supabase.rpc("start_store_reservation", {
      p_id: reservationId, p_owner: owner,
    });
    if (startError || !started) throw new Error("Unable to authorize Stripe session creation.");

    safeToRetry = false;
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      allow_promotion_codes: true,
      automatic_tax: { enabled: true },
      payment_method_types: ["card"],
      line_items: lineItems,
      expires_at: checkoutExpiresAt,
      client_reference_id: reservationId ?? undefined,
      metadata: { store: "JihadForge", reservationId: reservationId ?? "", reservationSnapshot: "v1" },
      customer_email: email || undefined,
      phone_number_collection: { enabled: true },
      shipping_address_collection: { allowed_countries: ["US"] },
      shipping_options: [{
        shipping_rate_data: {
          type: "fixed_amount",
          display_name: "U.S. standard shipping",
          fixed_amount: { amount: usShippingAmount, currency: "usd" },
          tax_behavior: "exclusive",
          tax_code: "txcd_92010001",
        },
      }],
      billing_address_collection: "auto",
      success_url: siteUrl + "/checkout/success?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: siteUrl + "/checkout/cancel",
    }, { idempotencyKey: "jihadforge-checkout/" + owner });

    stripeSessionId = session.id;
    const { error: attachError } = await supabase.rpc("attach_checkout_session", {
      p_reservation_id: reservationId,
      p_stripe_session_id: session.id,
    });
    if (attachError || !session.url) throw new Error("Unable to attach checkout.");

    const { error: finishError, data: finished } = await supabase.rpc("finish_store_checkout", {
      p_attempt: attempt, p_owner: owner, p_session: session.id,
    });
    if (finishError || !finished) throw new Error("Unable to save checkout attempt.");

    completed = true;
    return NextResponse.json({ url: session.url, sessionId: session.id });
  } catch {
    console.error("Checkout session creation failed.");
    return reject("Unable to create checkout session. Please try again later.", 503);
  } finally {
    if (!completed && reservationId && (!stripeSessionId ? safeToRetry : true)) {
      try {
        if (stripeSessionId) {
          const current = await stripe.checkout.sessions.retrieve(stripeSessionId);
          const closed = current.status === "open"
            ? await stripe.checkout.sessions.expire(stripeSessionId)
            : current;
          if (closed.status === "expired" && closed.payment_status === "unpaid") {
            const { error: releaseError } = await supabase.rpc("release_store_expired_checkout", {
              p_id: reservationId, p_session: stripeSessionId,
            });
            safeToRetry = !releaseError;
          }
        } else {
          const { error: cancelError } = await supabase.rpc("cancel_unattached_reservation", {
            p_reservation_id: reservationId,
          });
          safeToRetry = !cancelError;
        }
      } catch {
        safeToRetry = false;
        console.error("Checkout cleanup requires recovery.");
      }
    }
    if (!completed && safeToRetry) {
      try {
        const { error: finishError } = await supabase.rpc("finish_store_checkout", {
          p_attempt: attempt, p_owner: owner, p_session: null,
        });
        if (finishError) console.error("Unable to finish failed checkout attempt:", finishError.code);
      } catch {
        console.error("Unable to finish failed checkout attempt.");
      }
    }
  }
}
