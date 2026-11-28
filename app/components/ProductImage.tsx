import Image, { type ImageProps } from "next/image";
import { productImagePattern } from "@/lib/product-image-pattern";

export default function ProductImage({ src, alt, unoptimized, ...props }: ImageProps) {
  if (typeof src === "string" && !src.startsWith("/")) {
    // Keep existing images on legacy hosts usable without opening the optimizer to them.
    try {
      const url = new URL(src);
      unoptimized ||= url.protocol !== "https:" ||
        url.hostname !== productImagePattern.hostname ||
        !!url.port ||
        !url.pathname.startsWith(productImagePattern.pathname.slice(0, -2));
    } catch {
      src = "/brand/jf-logo-white.png";
    }
  }

  return <Image {...props} src={src} alt={alt} unoptimized={unoptimized} />;
}
