"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-auth";
import { createClient } from "@supabase/supabase-js";

async function getAdminClient() {
  await requireAdmin();

  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    }
  );
}

function refreshProductPages(productSlug: string) {
  revalidatePath("/");
  revalidatePath("/products");
  revalidatePath("/admin/products");
  revalidatePath(`/admin/products/${productSlug}`);
  revalidatePath(`/product/${productSlug}`);
  revalidatePath(`/products/${productSlug}`);
}

function parseQuantity(formData: FormData) {
  const rawQuantity = String(formData.get("quantity") ?? "");
  const quantity = Number(rawQuantity);

  if (
    !/^\d+$/.test(rawQuantity) ||
    !Number.isSafeInteger(quantity) ||
    quantity < 0 ||
    quantity > 2147483647
  ) {
    throw new Error("Invalid stock quantity.");
  }

  return quantity;
}

async function saveInventory(formData: FormData, action: "stock" | "edit" | "create") {
  const supabase = await getAdminClient();
  const { data, error } = await supabase.rpc("mutate_store_variant", {
    p_product: String(formData.get("productId") ?? ""),
    p_variant: String(formData.get("variantId") ?? "") || null,
    p_action: action,
    p_fields: {
      quantity: action === "edit" ? null : parseQuantity(formData),
      expectedQuantity: action === "stock" ? Number(formData.get("originalQuantity") ?? "-1") : null,
      size: action === "create" ? String(formData.get("size") ?? "").trim() : null,
      color: action === "create" ? String(formData.get("color") ?? "").trim() : null,
      sku: String(formData.get("sku") ?? "").trim() || null,
      previousSku: String(formData.get("previousSku") ?? "") || null,
      previousActive: formData.get("previousActive") === "true",
      active: formData.get("active") === "on",
    },
  });
  if (error?.code === "23505") throw new Error("This variant or SKU already exists.");
  if (error || typeof data !== "string") {
    throw new Error("Unable to save. Check reservations, refresh the page, and try again.");
  }
  refreshProductPages(data);
}

export async function updateVariantStock(formData: FormData) {
  await saveInventory(formData, "stock");
}

export async function addVariant(formData: FormData) {
  await saveInventory(formData, "create");
}

export async function editVariant(formData: FormData) {
  await saveInventory(formData, "edit");
}
