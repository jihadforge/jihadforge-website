import type { NextConfig } from "next";
import { productImagePattern } from "./lib/product-image-pattern";
import { assertProductionConfiguration } from "./lib/production-config";

assertProductionConfiguration(process.env);

const nextConfig: NextConfig = {
  ...(process.env.JIHADFORGE_STAGING === "1" ? { distDir: ".next/staging" } : {}),
  images: {
    remotePatterns: [productImagePattern],
  },
};

export default nextConfig;
