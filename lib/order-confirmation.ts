import "server-only";

import { sendOrderEmail } from "@/lib/order-email";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrderItem } from "@/lib/orders-db";

import { isSettledPayment, settledPaymentStatuses } from "@/lib/payment-status";

const retryWindowMs = 23 * 60 * 60 * 1000;

type ConfirmationOrder = {
  stripe_session_id: string;
  customer_email: string | null;
  customer_name: string | null;
  items: OrderItem[] | null;
  currency: string | null;
  subtotal_amount: number | null;
  discount_amount: number | null;
  shipping_amount: number | null;
  tax_amount: number | null;
  total_amount: number | null;
  confirmation_email_claimed_at: string | null;
  confirmation_email_sent_at: string | null;
  inventory_deducted: boolean | null;
  payment_status: string | null;
};

function formatMoney(amount: number, currency = "usd") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amount / 100);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const replacements: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return replacements[character] ?? character;
  });
}

export async function sendOrderConfirmation(
  supabase: SupabaseClient,
  sessionId: string
): Promise<"sent" | "skipped" | "needs_review"> {
  const { data, error } = await supabase
    .from("orders")
    .select("stripe_session_id, customer_email, customer_name, items, currency, subtotal_amount, discount_amount, shipping_amount, tax_amount, total_amount, confirmation_email_claimed_at, confirmation_email_sent_at, inventory_deducted, payment_status")
    .eq("stripe_session_id", sessionId)
    .single();

  if (error) throw error;

  const order = data as ConfirmationOrder;
  if (!order.customer_email || order.confirmation_email_sent_at) return "skipped";
  if (!order.inventory_deducted || !isSettledPayment(order.payment_status)) {
    throw new Error("Order is not ready for confirmation.");
  }

  let retryUntil = order.confirmation_email_claimed_at;
  if (!retryUntil) {
    // Legacy claims stored the time of the attempt. Store a future deadline
    // for keyed sends so legacy or expired claims cannot be replayed.
    retryUntil = new Date(Date.now() + retryWindowMs).toISOString();
    const { data: claimed, error: claimError } = await supabase
      .from("orders")
      .update({ confirmation_email_claimed_at: retryUntil })
      .eq("stripe_session_id", sessionId)
      .is("confirmation_email_claimed_at", null)
      .is("confirmation_email_sent_at", null)
      .select("stripe_session_id")
      .maybeSingle();

    if (claimError) throw claimError;
    if (!claimed) return "skipped"; // The competing worker owns the first attempt.
  }

  if (Date.parse(retryUntil) <= Date.now()) {
    console.warn("Order confirmation requires delivery review:", sessionId);
    return "needs_review";
  }

  const items = order.items ?? [];
  const currency = order.currency ?? "usd";
  const customerName = order.customer_name || "Customer";
  const itemRows = items
    .map((item) => {
      const details = [
        item.size ? `Size: ${item.size}` : null,
        item.color ? `Color: ${item.color}` : null,
        `Qty: ${item.quantity}`,
      ]
        .filter(Boolean)
        .join(" • ");

      return `
        <tr>
          <td style="padding:16px 0;border-bottom:1px solid #e5e5e5;">
            <div style="font-size:16px;font-weight:600;">
              ${escapeHtml(item.name ?? "JihadForge Product")}
            </div>
            <div style="margin-top:5px;font-size:14px;color:#666;">
              ${escapeHtml(details)}
            </div>
          </td>
          <td style="padding:16px 0;border-bottom:1px solid #e5e5e5;text-align:right;white-space:nowrap;">
            ${formatMoney(item.total_amount ?? 0, currency)}
          </td>
        </tr>
      `;
    })
    .join("");

  const subtotal = order.subtotal_amount ?? 0;
  const discount = order.discount_amount ?? 0;
  const shipping = order.shipping_amount ?? 0;
  const tax = order.tax_amount ?? 0;
  const total = order.total_amount ?? 0;

  const emailHtml = `
    <!DOCTYPE html>
    <html>
      <body style="margin:0;padding:40px 15px;background:#f5f5f5;font-family:Arial,Helvetica,sans-serif;color:#111;">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:auto;background:#fff;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background:#000;color:#fff;text-align:center;padding:28px 20px;">
              <div style="font-size:26px;font-weight:700;letter-spacing:3px;">
                JIHADFORGE
              </div>
              <div style="margin-top:8px;font-size:12px;letter-spacing:2px;color:#ccc;">
                BUILT WITH PURPOSE
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="font-size:24px;margin:0 0 14px;">
                Order confirmed
              </h1>
              <p style="font-size:16px;line-height:1.6;">
                As-salamu alaykum ${escapeHtml(customerName)},
              </p>
              <p style="color:#555;font-size:15px;line-height:1.6;">
                Thank you for your order. ${order.payment_status === "no_payment_required"
                  ? "Your order is confirmed and we are preparing it for shipment."
                  : "We've received your payment\n                and are preparing your JihadForge order."}
              </p>
              <table width="100%" cellpadding="0" cellspacing="0">
                ${itemRows}
              </table>
              <table width="100%" style="margin-top:24px;font-size:14px;">
                <tr>
                  <td style="padding:6px 0;color:#666;">Subtotal</td>
                  <td style="text-align:right;">
                    ${formatMoney(subtotal, currency)}
                  </td>
                </tr>
                  ${discount > 0 ? `<tr>
                    <td style="padding:6px 0;color:#666;">Discount</td>
                    <td style="text-align:right;">${formatMoney(-discount, currency)}</td>
                  </tr>
                  ` : ""}<tr>
                    <td style="padding:6px 0;color:#666;">Shipping</td>
                  <td style="text-align:right;">
                    ${formatMoney(shipping, currency)}
                  </td>
                </tr>
                ${
                  tax > 0
                    ? `<tr>
                        <td style="padding:6px 0;color:#666;">Tax</td>
                        <td style="text-align:right;">
                          ${formatMoney(tax, currency)}
                        </td>
                      </tr>`
                    : ""
                }
                <tr>
                  <td style="padding-top:14px;border-top:1px solid #ddd;font-size:17px;font-weight:700;">
                    Total
                  </td>
                  <td style="padding-top:14px;border-top:1px solid #ddd;text-align:right;font-size:17px;font-weight:700;">
                    ${formatMoney(total, currency)}
                  </td>
                </tr>
              </table>
              <p style="margin-top:30px;color:#666;font-size:14px;line-height:1.6;">
                We'll send you another update when your order ships.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:22px;background:#f1f1f1;text-align:center;color:#777;font-size:12px;">
              JihadForge • Built With Purpose
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;

  const result = await sendOrderEmail({
    from: "JihadForge <orders@jihadforge.com>",
    to: [order.customer_email],
    subject: "Your JihadForge order is confirmed",
    html: emailHtml,
  }, "order-confirmation/v1/" + sessionId);

  if (result.error || !result.data?.id) {
    throw new Error("Resend did not confirm acceptance: " + (result.error?.name ?? "missing email ID"));
  }

  const { error: markSentError } = await supabase
    .from("orders")
    .update({ confirmation_email_sent_at: new Date().toISOString() })
    .eq("stripe_session_id", sessionId)
    .is("confirmation_email_sent_at", null);

  if (markSentError) throw markSentError;
  return "sent";
}

export async function recoverOrderConfirmations(supabase: SupabaseClient) {
  const now = Date.now();
  const recentOrderCutoff = new Date(now - 48 * 60 * 60 * 1000).toISOString();
  const { data: pendingConfirmations, error: confirmationLookupError } =
    await supabase.from("orders")
      .select("stripe_session_id")
      .eq("inventory_deducted", true)
      .in("payment_status", [...settledPaymentStatuses])
      .not("customer_email", "is", null)
      .is("confirmation_email_sent_at", null)
      .or([
        "confirmation_email_claimed_at.gt." + new Date(now).toISOString(),
        "and(confirmation_email_claimed_at.is.null,created_at.gte." + recentOrderCutoff + ")",
      ].join(","))
      .order("confirmation_email_claimed_at")
      .limit(25);

  if (confirmationLookupError) throw confirmationLookupError;

  let recovered = 0;
  let failures = 0;
  for (const order of pendingConfirmations ?? []) {
    try {
      const result = await sendOrderConfirmation(supabase, order.stripe_session_id);
      if (result === "sent") recovered++;
    } catch (emailError) {
      failures++;
      console.error("Confirmation recovery failed:", order.stripe_session_id, emailError);
    }
  }

  return { recovered, failures };
}
