"use client";

import { useActionState, useState } from "react";
import type { getInventoryOverview } from "@/lib/admin-store";
import { saveInventoryBatch } from "./actions";

export default function InventoryGrid({ rows, threshold }: { rows: Awaited<ReturnType<typeof getInventoryOverview>>; threshold: number }) {
  const [message, action, pending] = useActionState(saveInventoryBatch, "");
  const [edits, setEdits] = useState<Record<string, { value: string; expected: number }>>({});
  const changed = rows.filter(row => edits[row.variant_id] && edits[row.variant_id].value !== String(row.on_hand)).length;
  return (
    <form action={action} className="space-y-4" onSubmit={(event) => {
      if (!window.confirm("Save " + changed + " stock adjustments?")) event.preventDefault();
    }}>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-left text-sm">
          <thead><tr>{["Product / variant", "SKU", "On hand", "Held", "Available", "New quantity"].map(heading =>
            <th key={heading} scope="col" className="p-3">{heading}</th>)}</tr></thead>
          <tbody>{rows.map(row => {
            const edit = edits[row.variant_id];
            const hasChange = edit && edit.value !== String(row.on_hand);
            return (
            <tr key={row.variant_id} className="border-t">
              <th scope="row" className="min-w-40 p-3">{row.name}<span className="block font-normal">{row.color} · {row.size}</span></th>
              <td className="p-3">{row.sku || "—"}</td><td className="p-3">{row.on_hand}</td><td className="p-3">{row.held}</td>
              <td className="p-3">{row.active ? row.available : "Inactive"}
                {row.active && row.available <= threshold && <small className="block">{row.available === 0 ? "Out of stock" : "Low stock"}</small>}
              </td>
              <td className="p-3"><input type="number" min={row.held} max={2147483647} step={1} required
                aria-label={row.name + " " + row.color + " " + row.size + " stock"}
                name={hasChange ? `quantity:${row.product_id}:${row.variant_id}:${edit.expected}` : undefined}
                value={edit?.value ?? row.on_hand} className="w-24 rounded border p-2"
                onChange={event => setEdits({ ...edits, [row.variant_id]: {
                  value: event.target.value, expected: hasChange ? edit.expected : row.on_hand,
                } })} /></td>
            </tr>);
          })}</tbody>
        </table>
      </div>
      <label className="block text-sm">Adjustment reason <input name="reason" required maxLength={300} className="mt-1 block w-full max-w-lg rounded border p-2" /></label>
      <p aria-live="polite">{changed} unsaved changes</p>
      <button disabled={!changed || pending} className="rounded bg-black px-4 py-2 text-white disabled:opacity-50">{pending ? "Saving…" : "Save inventory"}</button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
