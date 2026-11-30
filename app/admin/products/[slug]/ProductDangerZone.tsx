"use client";

import { useActionState, useId, useRef, useState } from "react";
import { permanentlyDeleteProduct } from "./product-deletion-actions";
import { productDeletionReason } from "./product-deletion-reason";

export default function ProductDangerZone({ id, name, blocker, archived }: {
  id: string; name: string; blocker: string | null; archived: boolean;
}) {
  const [message, action, pending] = useActionState(permanentlyDeleteProduct, "");
  const [confirmation, setConfirmation] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const explanation = useId();

  return (
    <section className="mt-8 space-y-3 rounded-xl border border-red-200 bg-white p-5" aria-label="Danger Zone">
      <h2 className="text-xl font-semibold text-red-800">Danger Zone</h2>
      {blocker ? <p className="text-sm">{productDeletionReason(blocker)}</p> :
        <p className="text-sm">Permanently remove this product and its catalog variants and image links.</p>}
      {!archived && <a href="#product-settings" className="block w-fit text-sm underline">Archive in product settings</a>}
      <button
        type="button"
        disabled={Boolean(blocker)}
        onClick={() => { setConfirmation(""); dialog.current?.showModal(); }}
        className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
      >Delete Product</button>
      <dialog ref={dialog} aria-labelledby={title} aria-describedby={explanation}
        onCancel={event => { if (pending) event.preventDefault(); }}
        className="m-auto max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border bg-white p-5 shadow-xl backdrop:bg-black/50">
        <h3 id={title} className="text-lg font-semibold">Permanently delete product?</h3>
        <p id={explanation} className="mt-2 break-words text-sm">Deleting <strong>{name}</strong> cannot be undone.</p>
        <form action={action} className="mt-4 space-y-3">
          <input type="hidden" name="productId" value={id} />
          <label className="block text-sm">
            Type the exact product name to confirm
            <input name="confirmation" value={confirmation} required autoComplete="off"
              onChange={event => setConfirmation(event.target.value)} className="mt-1 block w-full rounded border p-2" />
          </label>
          {message && <div role="alert" className="text-sm">{message}
            {!archived && <p>Use product settings to archive instead.</p>}
          </div>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={pending} onClick={() => dialog.current?.close()} className="rounded-lg border px-3 py-2 text-sm">Cancel</button>
            <button type="submit" disabled={pending || confirmation !== name}
              className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">
              {pending ? "Deleting…" : "Permanently delete"}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
