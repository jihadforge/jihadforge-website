"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-auth";
import { adminStore, uuidPattern } from "@/lib/admin-store";

export async function saveInventoryBatch(_message: string, form: FormData) {
  const user = await requireAdmin();
  const reason = String(form.get("reason") ?? "").trim();
  const rows = [];
  const variants = new Set<string>();
  for (const [name, value] of form) {
    if (!name.startsWith("quantity:")) continue;
    const [, product, variant, expected] = name.split(":");
    if (!uuidPattern.test(product) || !uuidPattern.test(variant) ||
        typeof value !== "string" || !/^\d{1,10}$/.test(value) || !/^\d{1,10}$/.test(expected) ||
        Number(value) > 2147483647 || Number(expected) > 2147483647 || variants.has(variant)) {
      return "Enter each stock quantity as a nonnegative whole number.";
    }
    variants.add(variant);
    if (Number(value) !== Number(expected)) rows.push({ product, variant, quantity: Number(value), expected: Number(expected) });
  }
  if (!rows.length || rows.length > 200 || !reason || reason.length > 300) return "Change up to 200 quantities and enter an adjustment reason.";
  const { error } = await adminStore().rpc("save_store_inventory", { p_actor: user.id, p_reason: reason, p_rows: rows });
  if (error) return "Nothing was saved. Refresh to check for stock changes or reservations and try again.";
  revalidatePath("/admin", "layout");
  revalidatePath("/");
  revalidatePath("/product/[slug]", "page");
  return "Saved " + rows.length + " stock adjustments.";
}
