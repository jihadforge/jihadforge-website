import "server-only";
import { adminStore } from "@/lib/admin-store";
import type { ReportFilters } from "@/lib/order-report";
import type { Order } from "@/lib/orders-db";

export async function searchOrders(filters: ReportFilters, genuine: boolean, selection = "*") {
  if (filters.invalid) return [];
  const rows: Order[] = [];
  const client = adminStore();
  // PostgREST applies pagination ordering to the projected RPC result.
  const columns = selection === "*" ? selection : [...new Set([...selection.split(","), "created_at", "id"])].join(",");
  for (let offset = 0; ; offset += 250) {
    const { error, data } = await client.rpc("search_store_orders", {
      p_search: filters.search, p_status: filters.status, p_start: filters.start,
      p_end: filters.end, p_genuine: genuine,
    }).select(columns).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 249);
    if (error) throw new Error("Unable to load filtered orders.");
    rows.push(...data as unknown as Order[]);
    if (data.length < 250) return rows;
  }
}
