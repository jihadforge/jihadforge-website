import type { MetadataRoute } from "next";
import { isIndexableDeployment, siteOrigin } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  if (!isIndexableDeployment) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/api", "/login", "/cart", "/checkout"] },
    sitemap: siteOrigin + "/sitemap.xml",
  };
}
