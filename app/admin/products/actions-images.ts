"use server";

import { requireAdmin } from "@/lib/admin-auth";
import { imageFormats, imageUploadLimit, isProductImageType } from "@/lib/image-upload";
import { revalidatePath } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

function refreshProductPages(slug: string) {
  revalidatePath("/");
  revalidatePath("/admin/products");
  revalidatePath("/admin/products/" + slug);
  revalidatePath("/product/" + slug);
}

async function findProduct(id: string) {
  const { data, error } = await supabase.from("products")
    .select("id, slug").eq("id", id).maybeSingle();
  if (error || !data) throw new Error("Product not found.");
  return data;
}

function validUploadPath(path: string, id: string) {
  return path.startsWith(id + "/") &&
    /^[a-f0-9-]{36}\.(jpeg|png|webp)$/i.test(path.slice(id.length + 1));
}

async function removeImageAsset(path: string) {
  try {
    const { error } = await supabase.storage.from("products").remove([path]);
    if (error) console.error("Product image cleanup failed:", path);
  } catch {
    console.error("Product image cleanup must be retried:", path);
  }
}

export async function beginProductImageUpload(productId: string, type: string, size: number) {
  await requireAdmin();
  if (!isProductImageType(type)) throw new Error("Choose a JPG, PNG, or WebP image.");
  if (!Number.isSafeInteger(size) || size < 1 || size > imageUploadLimit) {
    throw new Error("Choose an image no larger than 10 MB.");
  }

  const product = await findProduct(productId);
  const path = product.id + "/" + crypto.randomUUID() + "." + imageFormats[type];
  const { data, error } = await supabase.storage.from("products")
    .createSignedUploadUrl(path, { upsert: false });
  if (error || !data) throw new Error("Unable to start the upload.");
  return { path, token: data.token };
}

export async function finalizeProductImageUpload(productId: string, path: string) {
  await requireAdmin();
  const product = await findProduct(productId);
  if (!validUploadPath(path, product.id)) throw new Error("Invalid upload location.");

  const storage = supabase.storage.from("products");
  const { data: { publicUrl } } = storage.getPublicUrl(path);
  const { data: existing, error: lookupError } = await supabase.from("product_images")
    .select("id").eq("product_id", product.id).eq("image_url", publicUrl).limit(1);
  if (lookupError) throw new Error("Unable to verify the image. Retry saving it.");
  if (existing.length) {
    refreshProductPages(product.slug);
    return;
  }

  const { data: file, error: downloadError } = await storage.download(path);
  if (downloadError || !file) throw new Error("The uploaded file could not be read. Retry saving it.");

  let valid = false;
  if (file.size > 0 && file.size <= imageUploadLimit && isProductImageType(file.type)) {
    try {
      const metadata = await sharp(Buffer.from(await file.arrayBuffer())).metadata();
      valid = metadata.format === imageFormats[file.type] &&
        path.endsWith("." + metadata.format) && metadata.width > 0 && metadata.height > 0 &&
        metadata.width * metadata.height <= 50_000_000;
    } catch {
      valid = false;
    }
  }
  if (!valid) {
    await removeImageAsset(path);
    return { rejected: true };
  }

  const { error, data: saved } = await supabase.rpc("register_store_product_image", {
    p_product: product.id, p_url: publicUrl,
  });
  // Keep the uploaded asset when the database outcome may be ambiguous.
  // The client retries finalization for the same path instead of uploading again.
  if (error || !saved) throw new Error("The photo was uploaded but could not be saved. Retry saving it.");
  refreshProductPages(product.slug);
}

async function saveImageSettings(formData: FormData, featured: boolean) {
  const product = await findProduct(String(formData.get("productId") ?? ""));
  const image = String(formData.get("imageId") ?? "");
  const color = String(formData.get("color") ?? "").trim() || null;
  const { data, error } = await supabase.rpc("update_store_product_image", {
    p_product: product.id, p_image: image, p_set_featured: featured,
    p_color: color, p_color_main: !!color && formData.get("colorMain") === "on",
  });
  if (error || !data) throw new Error("Unable to save image settings. Check the selected color.");
  refreshProductPages(product.slug);
}

export async function setFeaturedProductImage(formData: FormData) {
  await requireAdmin();
  await saveImageSettings(formData, true);
}

export async function updateProductImage(formData: FormData) {
  await requireAdmin();
  await saveImageSettings(formData, false);
}

export async function editImageAltText(formData: FormData) {
  await requireAdmin();
  const product = await findProduct(String(formData.get("productId") ?? ""));
  const text = String(formData.get("altText") ?? "").trim();
  if (text.length > 240) throw new Error("Alt text must be 240 characters or fewer.");
  const { error, data } = await supabase.from("product_images").update({ alt_text: text || null })
    .eq("product_id", product.id).eq("id", String(formData.get("imageId") ?? "")).select("id").maybeSingle();
  if (error || !data) throw new Error("Unable to save alt text.");
  refreshProductPages(product.slug);
}

export async function moveImage(formData: FormData) {
  await requireAdmin();
  const product = await findProduct(String(formData.get("productId") ?? ""));
  const direction = Number(formData.get("direction"));
  if (direction !== -1 && direction !== 1) throw new Error("Invalid image direction.");
  const { error } = await supabase.rpc("move_store_image", {
    p_product: product.id, p_image: String(formData.get("imageId") ?? ""), p_direction: direction,
  });
  if (error) throw new Error("Unable to move the image.");
  refreshProductPages(product.slug);
}

export async function deleteProductImage(formData: FormData) {
  await requireAdmin();
  const product = await findProduct(String(formData.get("productId") ?? ""));
  const imageId = String(formData.get("imageId") ?? "");

  const { data: image, error } = await supabase.from("product_images")
    .delete().eq("id", imageId).eq("product_id", product.id)
    .select("image_url").maybeSingle();
  if (error) throw new Error("Unable to remove the image from the product.");
  refreshProductPages(product.slug);
  if (!image) return;

  // Unlink first. A failed storage cleanup leaves an orphan, not a broken gallery.
  try {
    const url = new URL(image.image_url);
    const marker = "/storage/v1/object/public/products/";
    if (url.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin ||
        !url.pathname.startsWith(marker)) return;
    const path = decodeURIComponent(url.pathname.slice(marker.length));
    if (!validUploadPath(path.replace(/\.jpg$/i, ".jpeg"), product.id)) return;
    const { data: references, error: referenceError } = await supabase.from("product_images")
      .select("id").eq("image_url", image.image_url).limit(1);
    if (!referenceError && !references.length) await removeImageAsset(path);
  } catch {
    console.error("Unlinked product image needs storage review:", imageId);
  }
}
