import ProductImage from "@/app/components/ProductImage";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  ImageIcon,
  Package,
} from "lucide-react";

import ProductForm from "./ProductForm";
import {
  deleteProductImage,
  setFeaturedProductImage,
  updateProductImage,
  editImageAltText,
  moveImage,
} from "../actions-images";
import StatusBadge from "@/app/components/admin/StatusBadge";
import { getDatabaseProduct } from "@/lib/products-db";
import ProductImageUpload from "./ProductImageUpload";
import { updateVariantStock, addVariant, editVariant } from "./inventory-actions";
import VariantControls from "./VariantControls";
import VariantMatrix from "./VariantMatrix";
import { duplicateProduct } from "./catalog-actions";
import { requireAdmin } from "@/lib/admin-auth";
import { adminStore } from "@/lib/admin-store";
import ProductDangerZone from "./ProductDangerZone";

type ProductPageProps = {
  params: Promise<{
    slug: string;
  }>;
};

export default async function ProductPage({
  params,
}: ProductPageProps) {
  const { slug } = await params;
  await requireAdmin();

  let product;

  try {
    product = await getDatabaseProduct(slug);
  } catch {
    notFound();
  }
  const deletion = await adminStore().rpc("store_product_deletion_blocker", { p_product: product.id });
  const deletionBlocker = deletion.error || (deletion.data !== null && typeof deletion.data !== "string")
    ? "unavailable" : deletion.data;

  const inventory = product.product_variants.reduce(
    (
      total: number,
      variant: {
        inventory_quantity: number | null;
      }
    ) => total + (variant.inventory_quantity ?? 0),
    0
  );

  const sortedImages = [...product.product_images].sort(
    (firstImage, secondImage) =>
      firstImage.position - secondImage.position || firstImage.id.localeCompare(secondImage.id)
  );

  return (
    <div className="w-full sm:px-8 sm:py-8">
      <Link
        href="/admin/products"
        className="mb-6 inline-flex items-center gap-2 text-sm font-medium text-neutral-600 transition hover:text-black"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to products
      </Link>

      <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h1 className="text-4xl font-bold">
            Edit Product
          </h1>

          <p className="mt-1 text-neutral-500">
            Update {product.name} and save the changes to your catalog.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={product.status} />
          {product.status === "draft" && <Link className="rounded border px-3 py-2 text-sm" href={`/admin/products/${product.slug}/preview`}>Preview draft</Link>}
          <form action={duplicateProduct}>
            <input type="hidden" name="productId" value={product.id} />
            <button className="rounded border px-3 py-2 text-sm">Duplicate as draft</button>
          </form>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Product Information */}
          <div id="product-settings" className="scroll-mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
            <h2 className="mb-6 text-xl font-semibold">
              Product information
            </h2>

            <ProductForm product={product} />
          </div>

          {/* Product Images */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm">
            <div className="border-b p-6">
              <div className="flex items-center gap-3">
                <ImageIcon className="h-5 w-5" />

                <div>
                  <h2 className="text-xl font-semibold">
                    Product images
                  </h2>

                  <p className="mt-1 text-sm text-neutral-500">
                    Upload and manage product photos for this item.
                  </p>
                </div>
              </div>
            </div>

            <div className="p-6">
              <ProductImageUpload productId={product.id} />

              <p className="mt-3 text-sm text-neutral-500">
                JPG, PNG, or WebP. Maximum file size: 10 MB.
              </p>

              {sortedImages.length === 0 ? (
                <div className="mt-6 rounded-lg border border-dashed border-neutral-300 p-8 text-center text-neutral-500">
                  No product images uploaded yet.
                </div>
              ) : (
                <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {sortedImages.map((image, index) => (
                    <div
                      key={image.id}
                      className="overflow-hidden rounded-lg border border-neutral-200"
                    >
                      <div className="relative aspect-square bg-neutral-100">
                        <ProductImage
                          src={image.image_url}
                          fill
                          sizes="(min-width: 1024px) 230px, (min-width: 640px) 40vw, 90vw"
                          alt={image.alt_text || `${product.name} product image`}
                          className="object-cover"
                        />
                      </div>

                      <div className="flex items-center justify-between p-3">
                        <span className="text-sm text-neutral-500">
                          Position {image.position}
                        </span>

                        {image.is_featured ? (
                          <span className="rounded-full bg-green-100 px-2 py-1 text-xs font-medium text-green-700">
                            Featured
                          </span>
                        ) : null}
                      </div>

                      <form action={moveImage} className="flex flex-wrap gap-2 border-t p-3">
                        <input type="hidden" name="imageId" value={image.id} />
                        <input type="hidden" name="productId" value={product.id} />
                        <button name="direction" value="-1" disabled={index === 0} className="rounded border px-2 py-1 text-sm disabled:opacity-40">Move earlier</button>
                        <button name="direction" value="1" disabled={index === sortedImages.length - 1} className="rounded border px-2 py-1 text-sm disabled:opacity-40">Move later</button>
                      </form>
                      <form action={editImageAltText} className="space-y-2 border-t p-3">
                        <input type="hidden" name="imageId" value={image.id} />
                        <input type="hidden" name="productId" value={product.id} />
                        <label className="block text-sm">Alt text <input name="altText" maxLength={240} defaultValue={image.alt_text ?? ""} className="block w-full rounded border p-2" /></label>
                        <button className="rounded border px-3 py-2 text-sm">Save alt text</button>
                      </form>
                      <form action={updateProductImage} className="space-y-2 border-t p-3">
                        <input type="hidden" name="imageId" value={image.id} />
                        <input type="hidden" name="productId" value={product.id} />
                        <label className="block text-sm font-medium">
                          Gallery color
                          <select name="color" defaultValue={image.color ?? ""} className="mt-1 w-full rounded-lg border p-2">
                            <option value="">All colors</option>
                            {[...new Set([...product.product_variants.map((variant) => variant.color), ...(image.color ? [image.color] : [])])].map((color) => (
                              <option key={color} value={color}>{color}</option>
                            ))}
                          </select>
                        </label>
                        <label className="flex items-center gap-2 text-sm">
                          <input type="checkbox" name="colorMain" defaultChecked={image.is_color_main} />
                          Use as main photo for this color
                        </label>
                        <button className="w-full rounded-lg border px-3 py-2 text-sm font-semibold hover:bg-neutral-100">
                          Save image settings
                        </button>
                      </form>

                      {!image.is_featured ? (
                        <form
                          action={setFeaturedProductImage}
                          className="border-t p-3"
                        >
                          <input
                            type="hidden"
                            name="imageId"
                            value={image.id}
                          />

                          <input
                            type="hidden"
                            name="productId"
                            value={product.id}
                          />

                          <input
                            type="hidden"
                            name="productSlug"
                            value={product.slug}
                          />

                          <button
                            type="submit"
                            className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold transition hover:bg-neutral-100"
                          >
                            Set as Featured
                          </button>
                        </form>
                      ) : (
                        <div className="border-t bg-green-50 p-3 text-center text-sm font-semibold text-green-700">
                          Featured Image
                        </div>
                      )}

                      <form
                        action={deleteProductImage}
                        className="border-t p-3"
                      >
                        <input
                          type="hidden"
                          name="imageId"
                          value={image.id}
                        />

                        <input
                          type="hidden"
                          name="productId"
                          value={product.id}
                        />

                        <input
                          type="hidden"
                          name="productSlug"
                          value={product.slug}
                        />

                        <button
                          type="submit"
                          className="w-full rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-50"
                        >
                          Delete Image
                        </button>
                      </form>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-6">
          {/* Product Summary */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm">
            <div className="border-b p-6">
              <div className="flex items-center gap-3">
                <Package className="h-5 w-5" />

                <h2 className="text-xl font-semibold">
                  Product summary
                </h2>
              </div>
            </div>

            <div className="space-y-5 p-6">
              <div className="flex items-center justify-between border-b pb-5">
                <span className="text-neutral-500">
                  Slug
                </span>

                <span className="max-w-[65%] break-all text-right font-medium">
                  {product.slug}
                </span>
              </div>

              <div className="flex items-center justify-between border-b pb-5">
                <span className="text-neutral-500">
                  Variants
                </span>

                <span className="font-medium">
                  {product.product_variants.length}
                </span>
              </div>

              <div className="flex items-center justify-between border-b pb-5">
                <span className="text-neutral-500">
                  Images
                </span>

                <span className="font-medium">
                  {product.product_images.length}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-neutral-500">
                  Total inventory
                </span>

                <span className="font-medium">
                  {inventory}
                </span>
              </div>
            </div>
          </div>

          {/* Variants */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm">
            <div className="border-b p-6">
              <h2 className="text-xl font-semibold">
                Variants
              </h2>
            </div>

            <form action={addVariant} className="space-y-4 border-b p-6">
              <input type="hidden" name="productId" value={product.id} />
              <h3 className="font-semibold">Add New Variant</h3>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-sm font-medium">
                  Size
                  <input name="size" placeholder="M" required className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" />
                </label>
                <label className="block text-sm font-medium">
                  Color
                  <input name="color" placeholder="Black" required className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" />
                </label>
              </div>
              <label className="block text-sm font-medium">
                SKU (optional)
                <input name="sku" placeholder="JF-BLK-M" className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" />
              </label>
              <label className="block text-sm font-medium">
                Inventory Quantity
                <input type="number" name="quantity" min="0" max="2147483647" step="1" defaultValue={0} required className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" />
              </label>
              <button type="submit" className="w-full rounded-lg bg-black px-4 py-3 font-semibold text-white hover:bg-neutral-800">
                + Add Variant
              </button>
            </form>

            <VariantMatrix product={product.id} />
            {product.product_variants.length === 0 ? (
              <div className="p-6 text-neutral-500">
                No variants yet.
              </div>
            ) : (
              

              product.product_variants.map((variant) => (
                <div key={variant.id} className="space-y-4 border-b p-5 last:border-b-0">
                  <form action={editVariant} className="grid gap-3 sm:grid-cols-2">
                    <input type="hidden" name="variantId" value={variant.id} />
                    <input type="hidden" name="productId" value={product.id} />
                    <label className="text-sm font-medium">
                      Size
                      <input value={variant.size} readOnly className="mt-1 w-full rounded-lg border p-2" />
                    </label>
                    <label className="text-sm font-medium">
                      Color
                      <input value={variant.color} readOnly className="mt-1 w-full rounded-lg border p-2" />
                    </label>
                    <label className="text-sm font-medium">
                      SKU
                      <input name="sku" defaultValue={variant.sku ?? ""} maxLength={100} className="mt-1 w-full rounded-lg border p-2" />
                    </label>
                    <p className="self-end py-2 text-sm">{variant.active ? "Active on storefront" : "Inactive"}</p>
                    <input type="hidden" name="active" value={String(variant.active)} />
                    <input type="hidden" name="previousSku" value={variant.sku ?? ""} />
                    <input type="hidden" name="previousActive" value={String(variant.active)} />
                    <p className="text-xs text-neutral-500 sm:col-span-2">To change size or color, add a replacement variant and deactivate the old one after its reservations clear.</p>
                    <button className="justify-self-start rounded-lg border px-3 py-2 text-sm font-semibold hover:bg-neutral-100">
                      Save variant
                    </button>
                  </form>
                  <form action={updateVariantStock} className="flex flex-wrap items-end gap-3">
                    <input type="hidden" name="variantId" value={variant.id} />
                    <input type="hidden" name="productId" value={product.id} />
                    <input type="hidden" name="originalQuantity" value={variant.inventory_quantity ?? 0} />
                    <label className="text-sm font-medium">Reason
                      <input name="reason" required maxLength={300} className="mt-1 block w-full rounded-lg border p-2" />
                    </label>
                    <label className="text-sm font-medium">
                      Stock
                      <input type="number" name="quantity" min="0" max="2147483647" step="1" required defaultValue={variant.inventory_quantity ?? 0} className="mt-1 block w-24 rounded-lg border p-2" />
                    </label>
                    <button className="rounded-lg bg-black px-3 py-2 text-sm font-semibold text-white hover:bg-neutral-800">
                      Save stock
                    </button>
                  </form>
                  <VariantControls productId={product.id} productName={product.name} variant={variant} />
                </div>
              ))
            )}
          </div>
        </div>
      </div>
      <ProductDangerZone id={product.id} name={product.name} blocker={deletionBlocker} archived={product.status === "archived"} />
    </div>
  );
}
