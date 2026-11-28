export const siteOrigin = (() => {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "");
    if (url.protocol === "https:" && !url.username && !url.password) return url.origin;
  } catch {
    // Local and preview renders use the canonical storefront domain.
  }
  return "https://www.jihadforge.com";
})();

export const isIndexableDeployment = process.env.VERCEL_ENV === "production";
export const defaultSocialImage = "/brand/jf-logo-white.png";
