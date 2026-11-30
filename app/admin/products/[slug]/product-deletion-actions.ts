"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adminStore, uuidPattern } from "@/lib/admin-store";
import { requireAdmin } from "@/lib/admin-auth";
import { productDeletionReason } from "./product-deletion-reason";

export async function permanentlyDeleteProduct(_message: string, form: FormData) {
  await requireAdmin();
  const id = form.get("productId");
  const confirmation = form.get("confirmation");
  if (typeof id !== "string" || !uuidPattern.test(id) ||
      typeof confirmation !== "string" || !confirmation) {
    return "Type the product name to confirm permanent deletion.";
  }
  const { data, error } = await adminStore().rpc("delete_store_product", {
    p_product: id,
    p_confirmation: confirmation,
  });
  if (error || typeof data !== "string") return productDeletionReason("unavailable");
  if (!data.startsWith("deleted:")) return productDeletionReason(data);

  const slug = encodeURIComponent(data.slice("deleted:".length));
  revalidatePath("/admin", "layout");
  revalidatePath("/");
  revalidatePath("/sitemap.xml");
  revalidatePath("/product/" + slug);
  redirect("/admin/products?deleted=1");
}
