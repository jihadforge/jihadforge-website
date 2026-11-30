"use client";

import { useActionState, useId, useRef } from "react";
import type { ProductVariant } from "@/lib/products-db";
import { deleteVariant, toggleVariant } from "./inventory-actions";

const button = "rounded-lg border px-3 py-2 text-sm font-semibold hover:bg-neutral-100 disabled:opacity-50";

export default function VariantControls({ productId, productName, variant }: {
  productId: string;
  productName: string;
  variant: ProductVariant;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const details = useId();
  const [toggleMessage, toggleAction, toggling] = useActionState(toggleVariant, "");
  const [deleteMessage, deleteAction, deleting] = useActionState(deleteVariant, "");
  const hasStock = variant.inventory_quantity !== 0;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <form action={toggleAction}>
          <input type="hidden" name="productId" value={productId} />
          <input type="hidden" name="variantId" value={variant.id} />
          <input type="hidden" name="previousSku" value={variant.sku ?? ""} />
          <input type="hidden" name="sku" value={variant.sku ?? ""} />
          <input type="hidden" name="previousActive" value={String(variant.active)} />
          <input type="hidden" name="active" value={String(!variant.active)} />
          <button className={button} disabled={toggling}>{variant.active ? "Deactivate" : "Activate"}</button>
        </form>
        <button type="button" className={button} disabled={hasStock} onClick={() => dialog.current?.showModal()}>
          Delete variant
        </button>
      </div>
      {hasStock && <p className="text-xs text-neutral-600">Variants with stock can be deactivated.</p>}
      {toggleMessage && <p role="alert" className="text-sm">{toggleMessage}</p>}

      <dialog ref={dialog} aria-labelledby={title} aria-describedby={details}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-white p-5 text-black shadow-xl backdrop:bg-black/50">
        <h3 id={title} className="text-lg font-semibold">Delete variant?</h3>
        <p id={details} className="mt-2 break-words text-sm text-neutral-700">
          Permanently delete {productName}, size {variant.size}, color {variant.color}.
          Variants with stock or order or reservation history can be deactivated instead.
        </p>
        <form action={deleteAction} className="mt-4 space-y-3">
          <input type="hidden" name="productId" value={productId} />
          <input type="hidden" name="variantId" value={variant.id} />
          {deleteMessage && <p role="alert" className="text-sm">{deleteMessage}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" autoFocus className={button} onClick={() => dialog.current?.close()}>Cancel</button>
            <button disabled={deleting} className="rounded-lg bg-black px-3 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50">
              {deleting ? "Deleting…" : "Permanently delete"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
