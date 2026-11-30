import Link from "next/link";
import StatusBadge from "@/app/components/admin/StatusBadge";
import SalesReport from "@/app/components/admin/SalesReport";
import { searchOrders } from "@/lib/admin-orders";
import { orderFilters } from "@/lib/order-report";
import { adminStore, getInventoryOverview, lowStockThreshold } from "@/lib/admin-store";
import { requireAdmin } from "@/lib/admin-auth";

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const filters = orderFilters(await searchParams);
  const [orders, stock, pending, exceptions, recent] = await Promise.all([
    searchOrders(filters, true, "id,currency,subtotal_amount,discount_amount,shipping_amount,tax_amount,total_amount"),
    getInventoryOverview(),
    adminStore().from("orders").select("id", { count: "exact", head: true }).like("stripe_session_id", "cs\\_live\\_%")
      .eq("fulfillment_status", "pending").in("payment_status", ["paid", "no_payment_required"]).eq("inventory_deducted", true),
    adminStore().from("orders").select("id", { count: "exact", head: true }).like("stripe_session_id", "cs\\_live\\_%")
      .eq("fulfillment_status", "pending").in("payment_status", ["paid", "no_payment_required"]).not("inventory_deducted", "is", true),
    adminStore().from("orders").select("id,customer_name,customer_email,payment_status,fulfillment_status,total_amount,created_at")
      .like("stripe_session_id", "cs\\_live\\_%").eq("inventory_deducted", true)
      .in("payment_status", ["paid", "no_payment_required"]).order("created_at", { ascending: false }).limit(5),
  ]);
  const available = stock.filter(row => row.active);

  return (
    <div className="w-full sm:px-8 sm:py-8">
      {/* Header */}
      <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-4xl font-bold">
            Dashboard
          </h1>

          <p className="mt-1 text-gray-500">
            Welcome back. Here&apos;s what&apos;s happening today.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link
            href="/admin/products/new"
            className="rounded-lg bg-black px-5 py-3 font-medium text-white transition hover:bg-neutral-800"
          >
            + Add Product
          </Link>

          <Link
            href="/admin/orders"
            className="rounded-lg border border-neutral-300 px-5 py-3 font-medium transition hover:bg-gray-50"
          >
            View Orders
          </Link>
        </div>
      </div>

      <SalesReport orders={orders} filters={filters} />
      <section className="mb-8 space-y-2 rounded-lg border bg-white p-4">
        <h2 className="text-xl font-semibold">Store operations</h2>
        <p><Link className="underline" href="/admin/inventory">Inventory</Link> · {available.reduce((sum, row) => sum + row.available, 0)} available · {available.filter(row => row.available > 0 && row.available <= lowStockThreshold()).length} low-stock variants · {available.filter(row => row.available === 0).length} out of stock</p>
        <p><Link className="underline" href="/admin/orders?status=pending">Pending orders</Link> · {pending.count ?? "Unavailable"} ready to ship · {exceptions.count ?? "Unavailable"} awaiting inventory confirmation</p>
      </section>

      {/* Recent Orders */}
      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <div className="border-b p-6">
          <h2 className="text-2xl font-semibold">
            Recent Orders
          </h2>
        </div>

          <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50">
              <tr className="text-left">
                <th className="p-4">Customer</th>
                <th className="p-4">Email</th>
                <th className="p-4">Payment</th>
                <th className="p-4">Status</th>
                <th className="p-4">Total</th>
              </tr>
            </thead>

            <tbody>
              {recent.data?.length ? (
                recent.data.map((order) => (
                  <tr
                    key={order.id}
                    className="border-t transition hover:bg-gray-50"
                  >
                    <td className="p-4">
                      {order.customer_name || "Guest customer"}
                    </td>

                    <td className="p-4">
                      {order.customer_email || "No email"}
                    </td>

                    <td className="p-4">
                      <StatusBadge
                        status={
                          order.payment_status ?? "unknown"
                        }
                      />
                    </td>

                    <td className="p-4">
                      <StatusBadge
                        status={
                          order.fulfillment_status ?? "pending"
                        }
                      />
                    </td>

                    <td className="p-4 font-semibold">
                      $
                      {(
                        (order.total_amount ?? 0) / 100
                      ).toFixed(2)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={5}
                    className="p-10 text-center text-gray-500"
                  >
                    No orders found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
