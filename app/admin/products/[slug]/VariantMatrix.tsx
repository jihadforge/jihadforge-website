"use client";

import { useActionState, useState } from "react";
import { createVariantMatrix } from "./catalog-actions";

export default function VariantMatrix({ product }: { product: string }) {
  const [message, action, pending] = useActionState(createVariantMatrix, "");
  const [sizes, setSizes] = useState("");
  const [colors, setColors] = useState("");
  const [prefix, setPrefix] = useState("");
  const sizeList = sizes.split(",").map(value => value.trim()).filter(Boolean);
  const colorList = colors.split(",").map(value => value.trim()).filter(Boolean);
  const count = sizeList.length * colorList.length;
  return <details className="border-b p-5">
    <summary className="cursor-pointer font-semibold">Create a variant matrix</summary>
    <form action={action} className="mt-3 space-y-3" onSubmit={event => {
      if (!window.confirm("Create " + count + " variants with zero stock?")) event.preventDefault();
    }}>
      <input type="hidden" name="productId" value={product} />
      <label className="block">Sizes, separated by commas <input required maxLength={1000} name="sizes" value={sizes} onChange={event => setSizes(event.target.value)} className="block w-full rounded border p-2" /></label>
      <label className="block">Colors, separated by commas <input required maxLength={1000} name="colors" value={colors} onChange={event => setColors(event.target.value)} className="block w-full rounded border p-2" /></label>
      <label className="block">Optional SKU prefix <input maxLength={90} name="skuPrefix" value={prefix} onChange={event => setPrefix(event.target.value)} className="block w-full rounded border p-2" /></label>
      {count > 100 ? <p>Limit each batch to 100 variants.</p> : count > 0 && <ul className="max-h-44 overflow-auto rounded border p-3 text-sm">
        {sizeList.flatMap((size, i) => colorList.map((color, j) => <li key={i + "-" + j}>{size} · {color}{prefix.trim() && " · " + prefix.trim() + "-" + (i + 1) + "-" + (j + 1)}</li>))}
      </ul>}
      <button disabled={pending || !count || count > 100} className="rounded bg-black px-4 py-2 text-white disabled:opacity-50">{pending ? "Creating…" : "Create variants"}</button>
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}
