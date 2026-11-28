import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendOrderEmail } from "@/lib/order-email";
import { settledPaymentStatuses } from "@/lib/payment-status";

const retryWindowMs = 23 * 60 * 60 * 1000;

function trackingLink(carrier: string, tracking: string) {
  const number = encodeURIComponent(tracking);
  switch (carrier) {
    case "USPS": return "https://tools.usps.com/go/TrackConfirmAction?tLabels=" + number;
    case "UPS": return "https://www.ups.com/track?tracknum=" + number;
    case "FedEx": return "https://www.fedex.com/fedextrack/?trknbr=" + number;
    case "DHL": return "https://www.dhl.com/us-en/home/tracking.html?tracking-id=" + number;
    default: return null;
  }
}

export async function sendShippingConfirmation(supabase: SupabaseClient, id: string) {
  const { data: order, error } = await supabase.from("orders")
    .select("id, shipping_email_payload, shipping_email_retry_until, shipping_email_sent_at")
    .eq("id", id)
    .eq("inventory_deducted", true)
    .in("payment_status", [...settledPaymentStatuses])
    .in("fulfillment_status", ["shipped", "delivered"])
    .maybeSingle();

  if (error) throw error;
  if (!order?.shipping_email_payload || order.shipping_email_sent_at) return false;

  let payload = order.shipping_email_payload;
  let retryUntil: string | null = order.shipping_email_retry_until;
  if (!retryUntil) {
    retryUntil = new Date(Date.now() + retryWindowMs).toISOString();
    const { data: claimed, error: claimError } = await supabase.from("orders")
      .update({ shipping_email_retry_until: retryUntil })
      .eq("id", id)
      .is("shipping_email_retry_until", null)
      .is("shipping_email_sent_at", null)
      .select("shipping_email_payload")
      .maybeSingle();
    if (claimError) throw claimError;
    if (!claimed?.shipping_email_payload) return false;
    payload = claimed.shipping_email_payload;
  }

  if (Date.parse(retryUntil) <= Date.now()) {
    console.warn("Shipping confirmation requires delivery review:", id);
    return false;
  }

  const { carrier, tracking, recipient } = payload as {
    carrier: string; tracking: string; recipient: string;
  };
  const link = trackingLink(carrier, tracking);
  const text = [
    "JIHADFORGE",
    "",
    "Your order is on its way.",
    "",
    "Carrier: " + carrier,
    "Tracking number: " + tracking,
    ...(link ? ["Track your package: " + link] : []),
    "",
    "For help with your order, contact support@jihadforge.com.",
  ].join("\n");
  const { data, error: sendError } = await sendOrderEmail({
    from: "JihadForge <orders@jihadforge.com>",
    to: [recipient],
    subject: "Your JihadForge order has shipped",
    text,
  }, "shipping-confirmation/v1/" + id);

  if (sendError || !data?.id) throw new Error("Shipping email was not confirmed by Resend.");

  const { error: markError } = await supabase.from("orders")
    .update({ shipping_email_sent_at: new Date().toISOString() })
    .eq("id", id)
    .is("shipping_email_sent_at", null);
  if (markError) throw markError;
  return true;
}

export async function recoverShippingConfirmations(supabase: SupabaseClient) {
  const { data, error } = await supabase.from("orders")
    .select("id")
    .not("shipping_email_payload", "is", null)
    .is("shipping_email_sent_at", null)
    .in("payment_status", [...settledPaymentStatuses])
    .in("fulfillment_status", ["shipped", "delivered"])
    .eq("inventory_deducted", true)
    .or("shipping_email_retry_until.is.null,shipping_email_retry_until.gt." + new Date().toISOString())
    .order("shipping_email_retry_until")
    .limit(25);

  if (error) throw error;
  let recovered = 0;
  let failures = 0;
  for (const order of data ?? []) {
    try {
      if (await sendShippingConfirmation(supabase, String(order.id))) recovered++;
    } catch {
      failures++;
      console.error("Shipping confirmation recovery failed:", order.id);
    }
  }
  return { recovered, failures };
}
