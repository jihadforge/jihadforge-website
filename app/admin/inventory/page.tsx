import { requireAdmin } from "@/lib/admin-auth";
import { adminStore, getInventoryOverview, lowStockThreshold } from "@/lib/admin-store";
import InventoryGrid from "./InventoryGrid";

export default async function InventoryPage() {
  await requireAdmin();
  const [rows, history] = await Promise.all([
    getInventoryOverview(),
    adminStore().from("inventory_adjustments")
      .select("id,product_name,size,color,before_quantity,after_quantity,reason,source,created_at,actor_id,operation_id")
      .order("id", { ascending: false }).limit(30),
  ]);
  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-bold">Inventory</h1>
      <p className="text-sm">Held stock includes unresolved checkout reservations until recovery releases them.</p>
      {rows.length ? <InventoryGrid rows={rows} threshold={lowStockThreshold()} /> : <p>No variants to adjust.</p>}
      <h2 className="text-xl font-semibold">Recent adjustments</h2>
      {history.error ? <p>Unable to load adjustment history.</p> :
        history.data?.length ? <ul className="divide-y rounded-lg border bg-white">{history.data.map(item =>
          <li key={item.id} className="p-3 text-sm">
            <strong>{item.product_name} · {item.color} · {item.size}</strong>
            <p>{item.before_quantity} → {item.after_quantity} · {item.source} · {item.reason}</p>
            <p className="break-all text-xs">Actor {item.actor_id ?? "system"} · Operation {item.operation_id}</p>
            <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString("en-US", { timeZone: "America/New_York" })} ET</time>
          </li>)}</ul> : <p>No adjustments recorded yet.</p>}
    </div>
  );
}
