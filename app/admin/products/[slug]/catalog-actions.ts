"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin-auth";
import { adminStore, uuidPattern } from "@/lib/admin-store";
import { normalizeColor } from "@/lib/storefront-product";

export async function duplicateProduct(form: FormData) {
  await requireAdmin();
  const product = String(form.get("productId") ?? "");
  if (!uuidPattern.test(product)) throw new Error("Invalid product.");
  const store = adminStore();
  const source = await store.from("products").select("slug").eq("id", product).single();
  if (source.error) throw new Error("Unable to locate the source product.");
  const slug = source.data.slug.slice(0, 110).replace(/-+$/, "") + "-copy-" + crypto.randomUUID().slice(0, 8);
  const copy = await store.rpc("duplicate_store_product", { p_product: product, p_slug: slug });
  if (copy.error) throw new Error("Unable to duplicate this product.");
  revalidatePath("/admin/products");
  redirect("/admin/products/" + slug);
}

export async function createVariantMatrix(_state: string, form: FormData) {
  const actor = await requireAdmin();
  const product = String(form.get("productId") ?? "");
  const sizes = String(form.get("sizes") ?? "").split(",").map(value => value.trim()).filter(Boolean);
  const colors = String(form.get("colors") ?? "").split(",").map(value => value.trim()).filter(Boolean);
  const prefix = String(form.get("skuPrefix") ?? "").trim();
  if (!uuidPattern.test(product) || !sizes.length || !colors.length || sizes.length * colors.length > 100 ||
      [...sizes, ...colors].some(value => value.length > 100) || prefix.length > 90 ||
      new Set(sizes.map(value => value.toUpperCase())).size !== sizes.length || new Set(colors.map(normalizeColor)).size !== colors.length) {
    return "Enter up to 100 unique size and color combinations.";
  }
  const rows = sizes.flatMap((size, i) => colors.map((color, j) => ({
    size, color, sku: prefix ? prefix + "-" + (i + 1) + "-" + (j + 1) : null, quantity: 0,
  })));
  const { error } = await adminStore().rpc("create_store_variants", { p_actor: actor.id, p_product: product, p_rows: rows });
  if (error) return "No variants were added. Check for existing combinations or SKUs.";
  revalidatePath("/admin/products");
  revalidatePath("/admin/products/[slug]", "page");
  revalidatePath("/product/[slug]", "page");
  return "Created " + rows.length + " variants with zero stock.";
}
