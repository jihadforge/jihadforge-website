"use client";

import { useEffect, useState } from "react";
import { useCart, type CartItem } from "./CartProvider";
import { formatPrice, findProductVariant } from "@/lib/storefront-product";

type InventoryVariant = {
  size: string;
  color: string;
  inventory_quantity: number;
  products: {
    slug: string;
    name: string;
    price_amount: number;
    currency: string;
  };
};

export function useCartInventory() {
  const { items } = useCart();
  const slugs = [...new Set(items.map((item) => item.productId))].sort();
  const query = new URLSearchParams(slugs.map((slug) => ["slug", slug])).toString();
  const [attempt, setAttempt] = useState(0);
  const requestKey = attempt + ":" + query;
  const [result, setResult] = useState<{
    key: string;
    variants: InventoryVariant[];
    error: string;
  }>();

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();

    async function loadInventory() {
      try {
        const response = await fetch("/api/inventory?" + query, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Inventory unavailable.");

        const data = await response.json();
        if (!Array.isArray(data.variants)) throw new Error("Invalid inventory response.");
        if (!controller.signal.aborted) {
          setResult({ key: requestKey, variants: data.variants, error: "" });
        }
      } catch {
        if (!controller.signal.aborted) {
          setResult({
            key: requestKey,
            variants: [],
            error: "Unable to check current stock. Please try again.",
          });
        }
      }
    }

    void loadInventory();
    return () => controller.abort();
  }, [query, requestKey]);

  const current = result?.key === requestKey ? result : undefined;
  const variants = current?.variants ?? [];
  const inventoryError = current?.error ?? "";
  const loading = Boolean(query) && !current;

  function refreshInventory() {
    setAttempt((previous) => previous + 1);
  }

  function findVariant(item: CartItem) {
    return findProductVariant(
      variants.filter((variant) => variant.products.slug === item.productId),
      item
    );
  }

  const lines = items.map((item) => {
    const variant = findVariant(item);
    return {
      ...item,
      name: variant?.products.name ?? item.name,
      price: variant ? variant.products.price_amount / 100 : item.price,
      currency: (variant?.products.currency ?? item.currency ?? "usd").toLowerCase(),
      stock: variant?.inventory_quantity ?? 0,
    };
  });

  const totals = new Map<string, number>();
  for (const line of lines) {
    totals.set(line.currency, (totals.get(line.currency) ?? 0) + line.price * line.quantity);
  }

  const unsupportedCurrency = lines.some((line) => line.currency !== "usd");
  const hasUnavailableItems = lines.some((line) => line.quantity > Math.min(line.stock, 10));

  return {
    items: lines,
    subtotal: Array.from(totals, ([currency, amount]) => formatPrice(amount, currency)).join(" + "),
    loading,
    inventoryError,
    refreshInventory,
    hasUnavailableItems,
    unsupportedCurrency,
    canCheckout: !loading && !inventoryError && lines.length > 0 && !hasUnavailableItems && !unsupportedCurrency,
  };
}
