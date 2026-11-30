"use server";

import { requireAdmin } from "@/lib/admin-auth";

import { revalidatePath } from "next/cache";
import { createClient } from "@supabase/supabase-js";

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

export async function updateProduct(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");

  const name = String(formData.get("name") ?? "").trim();

  const description = String(formData.get("description") ?? "").trim();

  const price = Number(formData.get("price"));

  const status = formData.get("status") as
    | "draft"
    | "active"
    | "archived";

  if (!id || !name || !String(formData.get("price") ?? "").trim() ||
      !Number.isFinite(price) || price < 0 || price > 999999.99 ||
      !["draft", "active", "archived"].includes(status)) {
    throw new Error("Invalid product details.");
  }

  const { data, error } = await supabase
    .from("products")
    .update({
      name,
      description,
      price_amount: Math.round(price * 100),
      status,
    })
    .eq("id", id).select("id").maybeSingle();

  if (error) {
    throw new Error(error.message);
  }
  if (!data) throw new Error("This product no longer exists.");

  revalidatePath("/admin/products");
  revalidatePath("/admin/products/[slug]", "page");
  revalidatePath("/");
  revalidatePath("/product/[slug]", "page");
}
