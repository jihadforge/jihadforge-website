import "server-only";

export function getStripeKey() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (process.env.VERCEL_ENV !== "production" && /^(sk|rk)_test_/.test(key ?? "")) return key;

  if (process.env.JIHADFORGE_STAGING === "1") return undefined;

  if (
    process.env.NODE_ENV === "production" &&
    process.env.VERCEL === "1" &&
    process.env.VERCEL_ENV === "production" &&
    /^(sk|rk)_live_/.test(key ?? "")
  ) {
    return key;
  }

  return undefined;
}

export function getCheckoutOrigin(key: string) {
  const live = /^(sk|rk)_live_/.test(key);
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  try {
    const url = new URL(configured || (live ? "" : "http://localhost:3000"));
    if (url.username || url.password || (live && url.protocol !== "https:") ||
        !["https:", "http:"].includes(url.protocol)) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}
