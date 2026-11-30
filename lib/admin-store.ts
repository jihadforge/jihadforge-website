import "server-only";
import { createClient } from "@supabase/supabase-js";

export function adminStore() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getInventoryOverview() {
  const rows: {
    product_id: string; variant_id: string; slug: string; name: string; size: string; color: string;
    sku: string | null; active: boolean; on_hand: number; held: number; available: number;
  }[] = [];
  const store = adminStore();
  for (let offset = 0; ; offset += 250) {
    const result = await store.rpc("store_inventory_overview").order("variant_id").range(offset, offset + 249);
    if (result.error) throw new Error("Inventory is temporarily unavailable.");
    rows.push(...result.data);
    if (result.data.length < 250) return rows.sort((a, b) => a.name.localeCompare(b.name) || a.color.localeCompare(b.color) || a.size.localeCompare(b.size, "en", { numeric: true }));
  }
}

export function lowStockThreshold() {
  const raw = process.env.LOW_STOCK_THRESHOLD;
  return raw && /^\d$|^\d{2,3}$/.test(raw) ? Number(raw) : 5;
}
