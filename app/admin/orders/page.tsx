import Link from "next/link";
import { Search } from "lucide-react";

import StatusBadge from "@/app/components/admin/StatusBadge";
import { requireAdmin } from "@/lib/admin-auth";
import { searchOrders } from "@/lib/admin-orders";
import { orderFilters } from "@/lib/order-report";
import ReportDates from "@/app/components/admin/ReportDates";

type OrdersPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function OrdersPage({
  searchParams,
}: OrdersPageProps) {
  await requireAdmin();
  const filters = orderFilters((await searchParams) ?? {});
  const status = filters.status ?? "all";
  const filteredOrders = await searchOrders(filters, false, "id,customer_name,customer_email,payment_status,fulfillment_status,total_amount,created_at");
  const exportParams = new URLSearchParams({ range: filters.range, status, search: filters.search ?? "",
    start: filters.start ?? "", end: filters.end ?? "" });

  return (
    <div className="w-full sm:px-8 sm:py-8">
      <div className="mb-8">
        <h1 className="text-4xl font-bold">Orders</h1>

        <p className="mt-1 text-gray-500">
          View and manage JihadForge customer orders.
        </p>
      </div>

      <div className="mb-6 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <form className="flex flex-wrap items-start gap-4">
          <ReportDates filters={filters} />
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />

            <input
              type="search"
              name="search"
              defaultValue={filters.search ?? ""}
              aria-label="Search orders"
              placeholder="Name, email, order or tracking number"
              className="w-full rounded-lg border border-neutral-300 py-3 pl-10 pr-4 outline-none transition focus:border-black"
            />
          </div>

          <select
            name="status"
            aria-label="Fulfillment status"
            defaultValue={status}
            className="rounded-lg border border-neutral-300 px-4 py-3 outline-none transition focus:border-black"
          >
            <option value="all">All statuses</option>
            <option value="pending">Pending</option>
            <option value="shipped">Shipped</option>
            <option value="delivered">Delivered</option>
          </select>
          {!filters.invalid && <a className="rounded border px-4 py-3 text-sm" href={"/admin/orders/export?" + exportParams}>Export live orders CSV</a>}

          <button
            type="submit"
            className="rounded-lg bg-black px-6 py-3 font-medium text-white transition hover:bg-neutral-800"
          >
            Filter
          </button>

          <Link
            href="/admin/orders"
            className="rounded-lg border border-neutral-300 px-6 py-3 text-center font-medium transition hover:bg-gray-50"
          >
            Clear
          </Link>
        </form>
      </div>

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <div className="border-b p-6">
          <h2 className="text-xl font-semibold">
            All Orders
          </h2>

          <p className="mt-1 text-sm text-gray-500">
            {filteredOrders.length} order
            {filteredOrders.length === 1 ? "" : "s"} found
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50">
              <tr className="text-left text-sm text-gray-600">
                <th className="p-4">Order</th>
                <th className="p-4">Customer</th>
                <th className="p-4">Email</th>
                <th className="p-4">Payment</th>
                <th className="p-4">Fulfillment</th>
                <th className="p-4">Total</th>
                <th className="p-4">Action</th>
              </tr>
            </thead>

            <tbody>
              {filteredOrders.length > 0 ? (
                filteredOrders.map((order) => (
                  <tr
                    key={order.id}
                    className="border-t transition hover:bg-gray-50"
                  >
                    <td className="p-4 font-medium">
                      #{order.id}
                    </td>

                    <td className="p-4">
                      {order.customer_name || "Guest"}
                    </td>

                    <td className="p-4 text-gray-600">
                      {order.customer_email || "No email"}
                    </td>

                    <td className="p-4">
                      <StatusBadge
                        status={
                          order.payment_status || "unknown"
                        }
                      />
                    </td>

                    <td className="p-4">
                      <StatusBadge
                        status={
                          order.fulfillment_status ||
                          "pending"
                        }
                      />
                    </td>

                    <td className="p-4 font-semibold">
                      $
                      {(
                        (order.total_amount ?? 0) / 100
                      ).toFixed(2)}
                    </td>

                    <td className="p-4">
                      <Link
                        href={`/admin/orders/${order.id}`}
                        className="font-medium text-black underline-offset-4 hover:underline"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={7}
                    className="p-10 text-center text-gray-500"
                  >
                    No orders match your search.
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
