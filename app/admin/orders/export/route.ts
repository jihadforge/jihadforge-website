import { requireAdmin } from "@/lib/admin-auth";
import { searchOrders } from "@/lib/admin-orders";
import { csvCell, orderAmounts, orderFilters } from "@/lib/order-report";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { await requireAdmin(); } catch { return new Response("Unauthorized", { status: 403 }); }
  const filters = orderFilters(Object.fromEntries(new URL(request.url).searchParams));
  if (filters.invalid) return new Response("Invalid date range", { status: 400 });
  const orders = await searchOrders(filters, true, "id,created_at,payment_status,fulfillment_status,currency,subtotal_amount,discount_amount,shipping_amount,tax_amount,total_amount");
  const rows = [["Order number", "Order date UTC", "Payment status", "Fulfillment status", "Currency",
    "Merchandise subtotal (minor units)", "Discount (minor units)", "Shipping (minor units)", "Sales tax (minor units)", "Total (minor units)"]];
  const data = orders.map(order => {
    const amounts = orderAmounts(order);
    return [String(order.id), order.created_at, order.payment_status, order.fulfillment_status,
      order.currency?.toUpperCase(), amounts.subtotal, amounts.discount, amounts.shipping, amounts.tax, amounts.total];
  });
  return new Response([...rows, ...data].map(row => row.map(csvCell).join(",")).join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="jihadforge-orders.csv"', "Cache-Control": "private, no-store" },
  });
}
