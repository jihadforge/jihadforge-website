import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin-auth";
import { getDatabaseProduct } from "@/lib/products-db";
import { ProductPresentation } from "@/app/product/[slug]/ProductClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Draft preview | JihadForge", robots: { index: false, follow: false, nocache: true } };

export default async function DraftPreview({ params }: { params: Promise<{ slug: string }> }) {
  await requireAdmin();
  const { slug } = await params;
  const product = await getDatabaseProduct(slug).catch(() => null);
  if (!product || product.status !== "draft") notFound();
  const images = [...product.product_images].sort((a, b) => Number(b.is_featured) - Number(a.is_featured) || a.position - b.position);
  return <div className="bg-black text-white">
    <div className="flex flex-wrap justify-between gap-2 border-b border-white/30 p-4">
      <p>Private draft preview</p>
      <Link className="underline" href={`/admin/products/${encodeURIComponent(slug)}`}>Back to editing</Link>
    </div>
    <ProductPresentation product={{ slug, name: product.name, description: product.description, currency: product.currency, price: product.price_amount / 100 }}
      images={images} variants={product.product_variants.filter(variant => variant.active).map(variant => ({
        id: variant.id, size: variant.size, color: variant.color, active: true, inventory_quantity: 1,
      }))} />
  </div>;
}
