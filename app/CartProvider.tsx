"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { findProductVariant } from "@/lib/storefront-product";

export type CartItem = {
  id: string;
  productId: string;
  name: string;
  price: number;
  currency?: string;
  size: string;
  color: string;
  quantity: number;
  image?: string;
};

type CartContextType = {
  items: CartItem[];
  cartCount: number;
  cartLoaded: boolean;
  addItem: (item: CartItem) => void;
  removeItem: (id: string, size: string, color: string) => void;
  updateQuantity: (
    id: string,
    size: string,
    color: string,
    quantity: number
  ) => void;
  clearCart: () => void;
  removePurchasedItems: (purchasedItems: CartItem[]) => void;
};

const CartContext = createContext<CartContextType | undefined>(undefined);

function restoreCart(savedCart: string): CartItem[] {
  const parsedCart: unknown = JSON.parse(savedCart);

  if (!Array.isArray(parsedCart)) {
    return [];
  }

  return parsedCart.flatMap((item): CartItem[] => {
    if (
      typeof item !== "object" ||
      item === null ||
      !("id" in item) ||
      !("name" in item) ||
      !("price" in item) ||
      !("size" in item) ||
      !("color" in item) ||
      !("quantity" in item)
    ) {
      return [];
    }

    const candidate = item as {
      id: unknown;
      productId?: unknown;
      name: unknown;
      price: unknown;
      size: unknown;
      color: unknown;
      quantity: unknown;
      image?: unknown;
      currency?: unknown;
    };

    if (
      typeof candidate.id !== "string" ||
      typeof candidate.name !== "string" ||
      typeof candidate.price !== "number" ||
      typeof candidate.size !== "string" ||
      typeof candidate.color !== "string" ||
      typeof candidate.quantity !== "number" ||
      !Number.isFinite(candidate.price) ||
      candidate.price < 0 ||
      !Number.isSafeInteger(candidate.quantity) ||
      candidate.quantity < 1
    ) {
      return [];
    }

    const possibleProductId =
      typeof candidate.productId === "string"
        ? candidate.productId
        : candidate.id;

    if (!possibleProductId.trim()) {
      return [];
    }

    return [
      {
        id: possibleProductId,
        productId: possibleProductId,
        name: candidate.name,
        price: candidate.price,
        currency: typeof candidate.currency === "string" && /^[a-z]{3}$/i.test(candidate.currency) ? candidate.currency : "usd",
        size: candidate.size,
        color: candidate.color,
        quantity: Math.floor(candidate.quantity),
        image:
          typeof candidate.image === "string"
            ? candidate.image
            : undefined,
      },
    ];
  });
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const cartLoaded = loaded;

  useEffect(() => {
    try {
      const savedCart = localStorage.getItem("jihadforge-cart");

      if (savedCart) {
        const restoredItems = restoreCart(savedCart);

        // eslint-disable-next-line react-hooks/set-state-in-effect
        setItems(restoredItems);
      }
    } catch {
      localStorage.removeItem("jihadforge-cart");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (loaded) {
      localStorage.setItem("jihadforge-cart", JSON.stringify(items));
    }
  }, [items, loaded]);

  function addItem(newItem: CartItem) {
    setItems((currentItems) => {
      const existingItem = findProductVariant(
        currentItems.filter((item) => item.productId === newItem.productId),
        newItem
      );

      if (existingItem) {
        return currentItems.map((item) =>
          item === existingItem
            ? {
                ...newItem,
                quantity: item.quantity + newItem.quantity,
              }
            : item
        );
      }

      return [...currentItems, newItem];
    });
  }

  function removeItem(id: string, size: string, color: string) {
    setItems((currentItems) =>
      currentItems.filter(
        (item) =>
          !(
            item.id === id &&
            item.size === size &&
            item.color === color
          )
      )
    );
  }

  function updateQuantity(
    id: string,
    size: string,
    color: string,
    quantity: number
  ) {
    if (quantity < 1) {
      removeItem(id, size, color);
      return;
    }

    setItems((currentItems) =>
      currentItems.map((item) =>
        item.id === id &&
        item.size === size &&
        item.color === color
          ? {
              ...item,
              quantity,
            }
          : item
      )
    );
  }

    const clearCart = useCallback(() => {
    setItems([]);
    localStorage.removeItem("jihadforge-cart");
  }, []);
  
  const removePurchasedItems = useCallback(
  (purchasedItems: CartItem[]) => {
    setItems((currentItems) =>
      currentItems.flatMap((item) => {
        const purchasedQuantity = purchasedItems
          .filter(
            (purchased) =>
              purchased.productId === item.productId &&
              purchased.size === item.size &&
              purchased.color === item.color
          )
          .reduce(
            (total, purchased) => total + purchased.quantity,
            0
          );

        const remainingQuantity =
          item.quantity - purchasedQuantity;

        return remainingQuantity > 0
          ? [{ ...item, quantity: remainingQuantity }]
          : [];
      })
    );
  },
  []
);

  const cartCount = useMemo(
    () => items.reduce((total, item) => total + item.quantity, 0),
    [items]
  );

  return (
    <CartContext.Provider
      value={{
        items,
        cartCount,
        cartLoaded,
        addItem,
        removeItem,
        updateQuantity,
        clearCart,
        removePurchasedItems,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);

  if (!context) {
    throw new Error("useCart must be used inside CartProvider.");
  }

  return context;
}