import SalesReport from "@/app/components/admin/SalesReport";
import { requireAdmin } from "@/lib/admin-auth";
import { searchOrders } from "@/lib/admin-orders";
import { orderFilters } from "@/lib/order-report";

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const filters = orderFilters(await searchParams);
  const orders = await searchOrders(filters, true, "id,currency,subtotal_amount,discount_amount,shipping_amount,tax_amount,total_amount");
  return <div className="space-y-4">
    <h1 className="text-4xl font-bold">Analytics</h1>
    <SalesReport orders={orders} filters={filters} />
  </div>;
}
