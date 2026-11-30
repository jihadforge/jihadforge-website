import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendOrderEmail } from "@/lib/order-email";
import { settledPaymentStatuses } from "@/lib/payment-status";

function canSendInProduction() {
  return process.env.VERCEL_ENV === "production" && process.env.JIHADFORGE_STAGING !== "1";
}

export function merchantNoticeFields(session: { livemode: boolean; id: string; metadata?: { store?: string } | null }) {
  const recipient = process.env.MERCHANT_ORDER_EMAIL?.trim();
  if (!canSendInProduction() || !session.livemode || !session.id.startsWith("cs_live_") ||
      session.metadata?.store !== "JihadForge" || !recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return {};
  return { merchant_notice_recipient: recipient, merchant_notice_deadline: new Date(Date.now() + 23 * 3600000).toISOString() };
}

export async function notifyMerchant(store: SupabaseClient, session: string): Promise<"sent" | "skipped" | "failed"> {
  if (!canSendInProduction() || !session.startsWith("cs_live_")) return "skipped";
  try {
    const { data: order, error } = await store.from("orders")
      .select("id,items,total_amount,currency,merchant_notice_recipient")
      .eq("stripe_session_id", session).eq("inventory_deducted", true)
      .in("payment_status", [...settledPaymentStatuses]).is("merchant_notice_sent_at", null)
      .gt("merchant_notice_deadline", new Date().toISOString()).maybeSingle();
    if (error) throw error;
    if (!order?.merchant_notice_recipient) return "skipped";
    const items = Array.isArray(order.items) ? order.items.map(item => `${item.quantity} × ${item.name ?? "Item"}`).join("\n") : "";
    const total = new Intl.NumberFormat("en-US", { style: "currency", currency: order.currency ?? "USD" }).format((order.total_amount ?? 0) / 100);
    const url = new URL("/admin/orders/" + encodeURIComponent(order.id), "https://www.jihadforge.com");
    const result = await sendOrderEmail({
      from: "JihadForge <orders@jihadforge.com>", to: order.merchant_notice_recipient,
      subject: "New JihadForge order #" + order.id, text: `Order #${order.id}\n\n${items}\n\nTotal: ${total}\n\nView order: ${url}`,
    }, "merchant-order/v1/" + session);
    if (result.error || !result.data?.id) throw new Error("Merchant notice not accepted.");
    const marked = await store.from("orders").update({ merchant_notice_sent_at: new Date().toISOString() })
      .eq("stripe_session_id", session).is("merchant_notice_sent_at", null);
    if (marked.error) throw marked.error;
    return "sent";
  } catch {
    console.warn("Merchant order notification needs a retry.");
    return "failed";
  }
}

export async function recoverMerchantNotices(store: SupabaseClient) {
  if (!canSendInProduction()) return { sent: 0, failed: 0 };
  try {
    const { data, error } = await store.from("orders").select("stripe_session_id")
      .eq("inventory_deducted", true).in("payment_status", [...settledPaymentStatuses])
      .is("merchant_notice_sent_at", null).gt("merchant_notice_deadline", new Date().toISOString())
      .order("merchant_notice_deadline").limit(25);
    if (error) throw error;
    const results = await Promise.all(data.map(order => notifyMerchant(store, order.stripe_session_id)));
    return { sent: results.filter(result => result === "sent").length, failed: results.filter(result => result === "failed").length };
  } catch {
    console.warn("Merchant notification recovery could not read pending orders.");
    return { sent: 0, failed: 1 };
  }
}
