type Line = {
  variantId: string | null;
  productId: string | null;
  size: string | null;
  color: string | null;
  quantity: number;
};

export function validOrderLines(items: Line[], requireStableIds: boolean) {
  const ids = new Set<string>();
  const combinations = new Set<string>();
  return items.length > 0 && items.every((item) => {
    if (!item.productId || !item.size?.trim() || !item.color?.trim() ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 ||
        (requireStableIds && !item.variantId)) return false;

    const key = JSON.stringify([item.productId, item.size.trim().toLowerCase(), item.color.trim().toLowerCase().replaceAll("grey", "gray")]);
    if (combinations.has(key) || (item.variantId && ids.has(item.variantId))) return false;

    combinations.add(key);
    if (item.variantId) ids.add(item.variantId);
    return true;
  });
}
