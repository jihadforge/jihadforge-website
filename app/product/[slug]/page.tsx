import type { Metadata } from "next";
import { defaultSocialImage, isIndexableDeployment } from "@/lib/site-url";
import { notFound } from "next/navigation";
import { createClient } from "@supabase/supabase-js";

import ProductClient from "./ProductClient";
import { getActiveProduct } from "@/lib/products-db";

export const dynamic = "force-dynamic";

type ProductPageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await getActiveProduct(slug);
  if (!product) return { title: "Page not found | JihadForge", robots: { index: false, follow: false } };

  const title = product.name + " | JihadForge";
  const description = product.description?.trim().replace(/\s+/g, " ").slice(0, 160) ||
    "Shop " + product.name + " from JihadForge.";
  const canonical = "/product/" + encodeURIComponent(product.slug);
  const image = product.product_images.find((photo) => photo.is_featured) ??
    [...product.product_images].sort((a, b) => a.position - b.position)[0];
  const images = [{ url: image?.image_url || defaultSocialImage, alt: image?.alt_text || product.name }];
  return {
    title, description,
    alternates: { canonical },
    robots: { index: isIndexableDeployment, follow: isIndexableDeployment },
    openGraph: { type: "website", siteName: "JihadForge", title, description, url: canonical, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { slug } = await params;
  const databaseProduct = await getActiveProduct(slug);

  if (!databaseProduct) notFound();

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

  const images = [...databaseProduct.product_images].sort(
    (firstImage, secondImage) => {
      if (
        firstImage.is_featured &&
        !secondImage.is_featured
      ) {
        return -1;
      }

      if (
        !firstImage.is_featured &&
        secondImage.is_featured
      ) {
        return 1;
      }

      return firstImage.position - secondImage.position;
    }
  );

  const variants = await Promise.all(
    databaseProduct.product_variants.filter((variant) => variant.active).map(async (variant) => {
      const { data: reserved, error } = await supabase.rpc(
        "active_reserved_quantity",
        {
          p_variant_id: variant.id,
        }
      );

      if (error) {
        throw new Error(
          "Unable to retrieve available inventory."
        );
      }

      return {
        id: variant.id,
        size: variant.size,
        color: variant.color,
        inventory_quantity: Math.max(
          0,
          variant.inventory_quantity - Number(reserved ?? 0)
        ),
        active: variant.active,
      };
    })
  );

  return (
    <ProductClient
      key={databaseProduct.slug}
      product={{
        slug: databaseProduct.slug,
        name: databaseProduct.name,
        description: databaseProduct.description,
        price: databaseProduct.price_amount / 100,
        currency: databaseProduct.currency,
      }}
      images={images}
      variants={variants}
    />
  );
}
