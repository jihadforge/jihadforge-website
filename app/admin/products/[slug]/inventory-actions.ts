"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-auth";
import { createClient } from "@supabase/supabase-js";

async function getAdminClient() {
  const actor = await requireAdmin();

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    }
  );
  return { supabase, actor };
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
  const { supabase, actor } = await getAdminClient();
  const product = String(formData.get("productId") ?? "");
  const variant = String(formData.get("variantId") ?? "");
  if (action === "stock") {
    const reason = String(formData.get("reason") ?? "").trim();
    const expected = Number(formData.get("originalQuantity") ?? "-1");
    if (!reason || reason.length > 300 || !Number.isSafeInteger(expected) || expected < 0 || expected > 2147483647) {
      throw new Error("Enter a reason and refresh the variant before saving.");
    }
    const { error } = await supabase.rpc("save_store_inventory", {
      p_actor: actor.id, p_reason: reason,
      p_rows: [{ product, variant, quantity: parseQuantity(formData), expected }],
    });
    if (error) throw new Error("Stock could not be saved. Refresh to check the current quantity and reservations.");
    revalidatePath("/admin", "layout");
    revalidatePath("/");
    revalidatePath("/product/[slug]", "page");
    return;
  }
  if (action === "create") {
    const { data, error } = await supabase.rpc("create_store_variants", {
      p_actor: actor.id, p_product: product, p_rows: [{
        quantity: parseQuantity(formData), size: String(formData.get("size") ?? "").trim(),
        color: String(formData.get("color") ?? "").trim(), sku: String(formData.get("sku") ?? "").trim() || null,
      }],
    });
    if (error?.code === "23505") throw new Error("This variant or SKU already exists.");
    if (error || typeof data !== "string") throw new Error("Unable to add this variant.");
    refreshProductPages(data);
    return;
  }
  const { data, error } = await supabase.rpc("mutate_store_variant", {
    p_product: product,
    p_variant: variant,
    p_action: action,
    p_fields: {
      size: null,
      color: null,
      sku: String(formData.get("sku") ?? "").trim() || null,
      previousSku: String(formData.get("previousSku") ?? "") || null,
      previousActive: formData.get("previousActive") === "true",
      active: ["true", "on"].includes(String(formData.get("active"))),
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

export async function toggleVariant(_state: string, formData: FormData) {
  try {
    await saveInventory(formData, "edit");
    return "";
  } catch {
    return "Unable to change status. Check for pending reservations and refresh before retrying.";
  }
}

export async function deleteVariant(_state: string, formData: FormData) {
  const { supabase } = await getAdminClient();
  const product = formData.get("productId");
  const variant = formData.get("variantId");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof product !== "string" || typeof variant !== "string" ||
      !uuid.test(product) || !uuid.test(variant)) {
    return "Invalid variant. Refresh the page and try again.";
  }

  const { data, error } = await supabase.rpc("delete_store_variant", {
    p_product: product,
    p_variant: variant,
  });

  if (!error && typeof data === "string" && data.startsWith("deleted:")) {
    refreshProductPages(data.slice("deleted:".length));
    return "";
  }

  switch (data) {
    case "stock": return "This variant still has stock. Deactivate it instead.";
    case "reservation": return "This variant has reservation history. Deactivate it instead.";
    case "order": return "This variant has order history. Deactivate it instead.";
    case "missing": return "This variant could not be found. Refresh the page.";
    default: return "Deletion is unavailable. Refresh the page or contact the store administrator.";
  }
}
