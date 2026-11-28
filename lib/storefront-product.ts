export const usShippingAmount = 599;

export function formatPrice(price: number, currency = "usd") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(price);
}

export function normalizeColor(color: string | null) {
  const normalized = (color ?? "").trim().toLowerCase();
  return normalized === "gray" ? "grey" : normalized;
}

export function findProductVariant<T extends { size: string; color: string }>(
  variants: T[],
  item: { productId: string; size: string; color: string }
) {
  const exact = variants.find((variant) =>
    variant.size === item.size && variant.color === item.color
  );
  if (exact || item.productId !== "awrah-forge-shorts") return exact;

  // Older carts used a fixed color spelling for the shorts.
  const aliases = variants.filter((variant) =>
    variant.size === item.size &&
    normalizeColor(variant.color) === normalizeColor(item.color)
  );
  return aliases.length === 1 ? aliases[0] : undefined;
}
