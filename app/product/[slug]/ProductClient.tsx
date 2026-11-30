
"use client";

import Image from "next/image";
import brandLogo from "@/public/brand/jf-logo-white.png";
import ProductImage from "@/app/components/ProductImage";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { formatPrice, normalizeColor } from "@/lib/storefront-product";
import { useCart, type CartItem } from "../../CartProvider";

type ProductImage = {
  id: string;
  image_url: string;
  alt_text?: string | null;
  is_featured: boolean;
  is_color_main: boolean;
  color: string | null;
  position: number;
};

type ProductVariant = {
  id: string;
  size: string;
  color: string;
  inventory_quantity: number;
  active: boolean;
};

type ProductClientProps = {
  product: {
    slug: string;
    name: string;
    description: string | null;
    price: number;
    currency: string;
  };
  images: ProductImage[];
  variants: ProductVariant[];
};

function imagesForColor(images: ProductImage[], color: string) {
  const matches = images.filter((image) =>
    !image.color || normalizeColor(image.color) === normalizeColor(color)
  );
  return matches.length ? matches : images;
}

const swatches: Record<string, string> = {
  black: "#000000",
  sand: "#E7CCAA",
  grey: "#B8B8B8",
  "olive green": "#667047",
};

function sortOption(a: string, b: string, preferredOrder: string[]) {
  const rank = (value: string) => {
    const index = preferredOrder.indexOf(value);
    return index === -1 ? preferredOrder.length : index;
  };
  return rank(a) - rank(b) || a.localeCompare(b);
}

export default function ProductClient(props: ProductClientProps) {
  const { addItem, cartCount } = useCart();
  return <ProductPresentation {...props} addItem={addItem} cartCount={cartCount} />;
}

export function ProductPresentation({
  product,
  images,
  variants,
  addItem,
  cartCount = 0,
}: ProductClientProps & { addItem?: (item: CartItem) => void; cartCount?: number }) {
  const [selectedSize, setSelectedSize] = useState("");
  const [selectedColor, setSelectedColor] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [addedToCart, setAddedToCart] = useState(false);

  const isAwrahShorts = product.slug === "awrah-forge-shorts";
  const sizes = [...new Set(variants.map((variant) => variant.size))];
  const colors = [...new Set(variants.map((variant) => variant.color))];

  if (isAwrahShorts) {
    const sizeOrder = ["S", "M", "L", "XL"];
    const colorOrder = Object.keys(swatches);
    sizes.sort((a, b) => sortOption(a, b, sizeOrder));
    colors.sort((a, b) => sortOption(normalizeColor(a), normalizeColor(b), colorOrder));
  }

  const touchStartX = useRef<number | null>(null);

  const galleryImages = useMemo(() => {
    if (!selectedColor) {
      return images;
    }

    return imagesForColor(images, selectedColor);
  }, [images, selectedColor]);

  const mainImage = useMemo(() => {
    if (!selectedColor) {
      return images.find((image) => image.is_featured) ?? images[0];
    }

    return (
      galleryImages.find((image) => image.is_color_main) ??
      galleryImages[0]
    );
  }, [images, galleryImages, selectedColor]);

  const currentImage = galleryImages[selectedIndex] ?? mainImage;
  const currentImageUrl = currentImage?.image_url ?? null;

  const selectedVariant = variants.find(
  (variant) =>
    variant.active &&
    variant.size === selectedSize &&
    variant.color === selectedColor
);

const remainingStock = selectedVariant?.inventory_quantity ?? 0;

function isSizeAvailable(size: string) {
  if (!selectedColor) {
    return variants.some(
      (variant) =>
        variant.active &&
        variant.size === size &&
        variant.inventory_quantity > 0
    );
  }

  return variants.some(
    (variant) =>
      variant.active &&
      variant.size === size &&
      variant.color === selectedColor &&
      variant.inventory_quantity > 0
  );
}

  const changeImage = useCallback(
    (direction: number) => {
      if (galleryImages.length < 2) return;

      setSelectedIndex((current) =>
        (current + direction + galleryImages.length) %
        galleryImages.length
      );
    },
    [galleryImages.length]
  );

  useEffect(() => {
    if (!isFullscreen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsFullscreen(false);
      }

      if (event.key === "ArrowLeft") {
        changeImage(-1);
      }

      if (event.key === "ArrowRight") {
        changeImage(1);
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [isFullscreen, changeImage]);

  function selectColor(color: string) {
    const matchingImages = imagesForColor(images, color);

    const mainIndex = matchingImages.findIndex((image) =>
      image.is_color_main && normalizeColor(image.color) === normalizeColor(color)
    );
    const frontIndex = mainIndex >= 0 ? mainIndex : matchingImages.findIndex((image) =>
      normalizeColor(image.color) === normalizeColor(color)
    );

    setSelectedColor(color);
    setSelectedSize((currentSize) => {
  const available = variants.some(
    (variant) =>
      variant.active &&
      variant.size === currentSize &&
      variant.color === color &&
      variant.inventory_quantity > 0
  );

  return available ? currentSize : "";
});
    setSelectedIndex(frontIndex >= 0 ? frontIndex : 0);
    setAddedToCart(false);
  }

  function handleAddToCart() {
    if (!addItem || !selectedVariant || remainingStock <= 0) return;

    const colorMainImage =
      galleryImages.find((image) => image.is_color_main)
        ?.image_url ??
      galleryImages[0]?.image_url ??
      images[0]?.image_url;

    addItem({
      id: product.slug,
      productId: product.slug,
      name: product.name,
      price: product.price,
      currency: product.currency,
      size: selectedSize,
      color: selectedColor,
      quantity: 1,
      image: colorMainImage,
    });

    setAddedToCart(true);
    window.setTimeout(() => setAddedToCart(false), 2000);
  }

  function handleTouchStart(event: React.TouchEvent) {
    touchStartX.current = event.touches[0].clientX;
  }

  function handleTouchEnd(event: React.TouchEvent) {
    if (touchStartX.current === null) return;

    const distance =
      event.changedTouches[0].clientX - touchStartX.current;

    if (Math.abs(distance) > 50) {
      changeImage(distance < 0 ? 1 : -1);
    }

    touchStartX.current = null;
  }

  return (
    <main className="min-h-screen bg-[#080808] text-white">
      <div className="mx-auto max-w-[1400px] px-5 py-10 sm:px-8 lg:px-12">
        {addItem && <div className="flex items-center justify-between gap-4">
          <Link
            href="/#shop"
            className="text-xs font-bold uppercase tracking-[0.2em] text-white/45 transition hover:text-white"
          >
            ← Back to shop
          </Link>

          <Link
            href="/cart"
            className="border border-white/20 px-4 py-3 text-xs font-bold uppercase tracking-[0.18em] transition hover:border-white hover:bg-white hover:text-black"
          >
            Cart ({cartCount})
          </Link>
        </div>}

        <section className="grid gap-12 py-14 lg:grid-cols-2 lg:items-start">
          <div>
            <div
              className="relative flex aspect-[4/5] items-center justify-center overflow-hidden border border-white/10 bg-[radial-gradient(circle_at_50%_34%,#303030_0%,#151515_42%,#090909_76%)]"
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
            >
              {currentImageUrl ? (
                <button
                  type="button"
                  onClick={() => setIsFullscreen(true)}
                  className="relative h-full w-full cursor-zoom-in"
                  aria-label="Open full-screen product image"
                >
                  <ProductImage
                    src={currentImageUrl}
                    fill
                    sizes="(min-width: 1024px) 55vw, 100vw"
                    alt={currentImage?.alt_text || `${product.name} ${selectedColor}`.trim()}
                    className="object-cover"
                  />
                </button>
              ) : (
                isAwrahShorts ? <ProductPlaceholder /> : <p className="text-sm text-white/40">Image coming soon</p>
              )}

              {galleryImages.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => changeImage(-1)}
                    aria-label="Previous image"
                    className="absolute left-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-2xl hover:bg-black"
                  >
                    ‹
                  </button>

                  <button
                    type="button"
                    onClick={() => changeImage(1)}
                    aria-label="Next image"
                    className="absolute right-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-2xl hover:bg-black"
                  >
                    ›
                  </button>
                </>
              )}

              {currentImageUrl && (
                <button
                  type="button"
                  onClick={() => setIsFullscreen(true)}
                  className="absolute bottom-4 right-4 z-10 bg-black/75 px-4 py-2 text-xs font-bold uppercase tracking-widest hover:bg-black"
                >
                  ⛶ Expand
                </button>
              )}
            </div>

            {galleryImages.length > 1 && (
              <div className="mt-4 grid grid-cols-4 gap-3 sm:grid-cols-5">
                {galleryImages.map((image, index) => (
                  <button
                    key={image.id}
                    type="button"
                    onClick={() => setSelectedIndex(index)}
                    aria-label={`View image ${index + 1}`}
                    aria-pressed={selectedIndex === index}
                    className={`relative aspect-square overflow-hidden border transition ${
                      selectedIndex === index
                        ? "border-white"
                        : "border-white/15 hover:border-white/60"
                    }`}
                  >
                    <ProductImage
                      src={image.image_url}
                      fill
                      sizes="(min-width: 640px) 15vw, 25vw"
                      alt=""
                      className="object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:sticky lg:top-10">
            <p className="text-xs font-bold uppercase tracking-[0.35em] text-white/35">
              {isAwrahShorts ? "Flagship Product" : "JihadForge"}
            </p>

            <h1 className="mt-5 break-words text-5xl font-bold uppercase leading-[0.9] tracking-[-0.04em] sm:text-7xl">
              {product.name}
            </h1>

            <p className="mt-6 text-2xl font-semibold">
              {formatPrice(product.price, product.currency)}
            </p>

            <p className="mt-7 max-w-xl text-lg leading-8 text-white/50">
              {product.description ?? (isAwrahShorts
                ? "Modest-performance shorts engineered for training, running, swimming, and everyday movement."
                : null)}
            </p>

            <div className="mt-10">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/55">
                Select size
              </p>

              <div className="mt-4 flex flex-wrap gap-3">
                {sizes.map((size) => {
  const available = isSizeAvailable(size);

  return (
    <button
      key={size}
      type="button"
      disabled={!available}
      onClick={() => {
        setSelectedSize(size);
        setAddedToCart(false);
      }}
      aria-pressed={selectedSize === size}
      className={`h-12 min-w-14 border px-4 text-sm font-bold transition ${
        !available
          ? "cursor-not-allowed border-white/10 text-white/20 line-through"
          : selectedSize === size
            ? "border-white bg-white text-black"
            : "border-white/20 hover:border-white"
      }`}
    >
      {size}
    </button>
  );
})}
              </div>
            </div>

            <div className="mt-8">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/55">
                Select color
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-5">
                {colors.map((color) => (
                  <button
                    key={color}
                    type="button"
                    title={color}
                    aria-label={`Select ${color}`}
                    aria-pressed={selectedColor === color}
                    onClick={() => selectColor(color)}
                    className={`relative min-h-11 rounded-full border-2 px-3 text-sm transition duration-200 ${Object.hasOwn(swatches, normalizeColor(color)) ? "w-11" : ""} ${
                      selectedColor === color
                        ? "scale-110 border-white ring-2 ring-white/30 ring-offset-4 ring-offset-[#080808]"
                        : "border-white/20 hover:scale-105 hover:border-white/60"
                    }`}
                    style={{
                      backgroundColor: Object.hasOwn(swatches, normalizeColor(color))
                        ? swatches[normalizeColor(color)]
                        : undefined,
                    }}
                  >
                    <span className={Object.hasOwn(swatches, normalizeColor(color)) ? "sr-only" : undefined}>
                      {color}
                    </span>
                  </button>
                ))}
              </div>

              <p className="mt-4 text-sm font-medium text-white/60">
                {selectedColor || "Select a color"}
              </p>
            </div>
            
            {selectedSize && selectedColor && (
  <p className="mt-6 text-sm font-medium text-white/60">
    {remainingStock <= 0
      ? "Out of stock"
      : remainingStock <= 5
        ? `Only ${remainingStock} left in stock`
        : "In stock"}
  </p>
)}
            <button
              type="button"
              onClick={handleAddToCart}
              disabled={
  !addItem || !selectedSize ||
  !selectedColor ||
  !selectedVariant ||
  remainingStock <= 0
}
              className="mt-10 w-full bg-white px-7 py-4 text-sm font-bold uppercase tracking-[0.18em] text-black transition enabled:hover:bg-[#c8c8c8] disabled:cursor-not-allowed disabled:bg-white/20 disabled:text-white/35 sm:w-auto"
            >
              {!addItem ? "Draft preview · purchasing disabled" : variants.length === 0 ? "Unavailable" : !selectedSize
                ? "Select a size"
                : !selectedColor
                  ? "Select a color"
                  : remainingStock <= 0
                ? "Out of stock"
                : addedToCart
                ? "Added to cart"
                : "Add to cart"}
            </button>

            {isAwrahShorts && <div className="mt-10 border-t border-white/10 pt-7">
              <h2 className="text-lg font-bold uppercase">
                Product details
              </h2>

              <p className="mt-4 max-w-xl text-sm leading-7 text-white/45">
                Designed to provide modest coverage without
                restricting movement. Built for workouts,
                outdoor activity, swimming, and everyday wear.
              </p>
            </div>}
          </div>
        </section>
      </div>

      {isFullscreen && currentImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Full-screen product gallery"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/95"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <button
            type="button"
            onClick={() => setIsFullscreen(false)}
            aria-label="Close full-screen gallery"
            className="absolute right-5 top-5 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-3xl hover:bg-white/25"
          >
            ×
          </button>

          <div className="pointer-events-none absolute inset-[5%]">
            <ProductImage
              src={currentImageUrl}
              fill
              unoptimized
              alt={currentImage?.alt_text || `${product.name} ${selectedColor}`.trim()}
              className="object-contain"
            />
          </div>

          {galleryImages.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => changeImage(-1)}
                aria-label="Previous full-screen image"
                className="absolute left-3 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-3xl hover:bg-white/25 sm:left-8"
              >
                ‹
              </button>

              <button
                type="button"
                onClick={() => changeImage(1)}
                aria-label="Next full-screen image"
                className="absolute right-3 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-3xl hover:bg-white/25 sm:right-8"
              >
                ›
              </button>
            </>
          )}

          <p className="absolute bottom-6 text-xs font-bold uppercase tracking-widest text-white/60">
            {selectedIndex + 1} / {galleryImages.length}
          </p>
        </div>
      )}
    </main>
  );
}

function ProductPlaceholder() {
  return (
    <div className="relative h-[62%] w-[54%]">
      <div className="absolute inset-x-[8%] top-0 h-[16%] border border-white/15 bg-[#252525]" />

      <div className="absolute bottom-0 left-0 h-[86%] w-[47%] skew-x-[-4deg] border border-white/10 bg-gradient-to-b from-[#242424] to-[#0d0d0d]" />

      <div className="absolute bottom-0 right-0 h-[86%] w-[47%] skew-x-[4deg] border border-white/10 bg-gradient-to-b from-[#242424] to-[#0d0d0d]" />

      <Image
        src={brandLogo}
        alt="JihadForge logo on Awrah Forge Shorts"
        className="absolute bottom-[14%] left-[10%] z-10 h-auto w-16 opacity-75"
      />
    </div>
  );
}
