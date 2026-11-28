import type { MetadataRoute } from "next";
import { getActiveProductSlugs } from "@/lib/products-db";
import { siteOrigin } from "@/lib/site-url";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const slugs = await getActiveProductSlugs();
  const pages = ["/", "/contact", "/faq", "/privacy", "/returns", "/shipping", "/terms"];
  return [
    ...pages.map((path) => ({ url: new URL(path, siteOrigin).href })),
    ...slugs.map((slug) => ({ url: siteOrigin + "/product/" + encodeURIComponent(slug) })),
  ];
}
