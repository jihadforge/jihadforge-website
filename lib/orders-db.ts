import "server-only";

import { createClient } from "@supabase/supabase-js";
import { settledPaymentStatuses } from "@/lib/payment-status";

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

export type OrderItem = {
  variantId?: string | null;
  productId: string | null;
  name: string | null;
  size: string | null;
  color: string | null;
  quantity: number | null;
  unit_amount: number | null;
  total_amount: number | null;
  discount_amount?: number | null;
  currency: string | null;
};

export type ShippingAddress = {
  name?: string | null;
  address?: {
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    postal_code?: string | null;
    country?: string | null;
  } | null;
};

export type FulfillmentStatus =
  | "pending"
  | "shipped"
  | "delivered";

export type Order = {
  id: string | number;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;

  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;

  shipping_address: ShippingAddress | null;
  shipping_carrier: string | null;
  tracking_number: string | null;
  shipping_email_payload?: { carrier: string; tracking: string; recipient: string } | null;
  shipping_email_sent_at?: string | null;
  shipping_email_retry_until?: string | null;

  items: OrderItem[] | null;

  subtotal_amount: number | null;
  discount_amount?: number | null;
  shipping_amount: number | null;
  tax_amount: number | null;
  total_amount: number | null;
  currency: string | null;

  payment_status: string | null;
  fulfillment_status: FulfillmentStatus;

  inventory_deducted: boolean | null;
  created_at: string;
};

export async function getOrders(): Promise<Order[]> {
  const { data, error } = await supabaseAdmin
    .from("orders")
    .select("*")
    .order("created_at", {
      ascending: false,
    });

  if (error) {
    console.error("Unable to retrieve orders:", error);
    throw new Error("Unable to retrieve orders.");
  }

  return (data ?? []) as Order[];
}

export async function getOrder(id: string): Promise<Order | null> {
  const { data, error } = await supabaseAdmin.from("orders")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error?.code === "22P02") return null;
  if (error) throw new Error("Unable to retrieve order.");
  return data as Order | null;
}

export async function updateOrderStatus(
  id: string,
  status: FulfillmentStatus
) {
  const update = supabaseAdmin
    .from("orders")
    .update({
      fulfillment_status: status,
    })
    .eq("id", id);
  if (status === "shipped" || status === "delivered") {
    update.eq("inventory_deducted", true)
      .in("payment_status", [...settledPaymentStatuses]);
  }
  const { data, error } = await update.select("id").maybeSingle();

  if (error) {
    console.error(
      "Unable to update order status:",
      error
    );

    throw new Error(
      "Unable to update order status."
    );
  }
  if (!data) {
    throw new Error("Order not found or payment and inventory are not confirmed.");
  }
}

export async function updateOrderTracking(id: string, carrier: string, tracking: string) {
  const { error, data } = await supabaseAdmin.rpc("queue_store_shipment", {
    p_id: id, p_carrier: carrier, p_tracking: tracking,
  });
  if (error || !data) throw new Error("Unable to save tracking for an unfulfilled or unpaid order.");
  return supabaseAdmin;
}
