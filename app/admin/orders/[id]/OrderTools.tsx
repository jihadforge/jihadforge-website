"use client";

import { useActionState, useState } from "react";
import { addNote } from "./add-note";

export function CopyShipping({ fields, address }: { fields: [string, string][]; address: string }) {
  const [message, setMessage] = useState("");
  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(label + " copied.");
    } catch {
      setMessage("Clipboard access failed. Select and copy the address manually.");
    }
  }
  if (!fields.length) return null;
  return <div className="my-4 space-y-2 print:hidden">
    <div className="flex flex-wrap gap-2">
      <button onClick={() => copy("Shipping address", address)} className="rounded border px-3 py-2 text-sm">Copy shipping address</button>
      {fields.map(([label, value]) => <button key={label} onClick={() => copy(label, value)} className="rounded border px-3 py-2 text-sm">Copy {label}</button>)}
    </div>
    <p role="status" className="text-sm">{message}</p>
  </div>;
}

export function NoteForm({ order }: { order: string }) {
  const [message, action, pending] = useActionState(addNote, "");
  return <form action={action} className="space-y-2">
    <input type="hidden" name="order" value={order} />
    <label className="block text-sm">Add an internal note
      <textarea name="note" maxLength={2000} required className="mt-1 block w-full rounded border p-2" />
    </label>
    <button disabled={pending} className="rounded bg-black px-4 py-2 text-white disabled:opacity-50">{pending ? "Saving…" : "Add note"}</button>
    {message && <p role="status">{message}</p>}
  </form>;
}

export function PrintButton() {
  return <button className="mb-4 rounded border px-4 py-2 print:hidden" onClick={() => window.print()}>Print or save as PDF</button>;
}
