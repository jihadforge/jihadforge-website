"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-auth";
import { adminStore } from "@/lib/admin-store";

export async function addNote(_state: string, form: FormData) {
  const actor = await requireAdmin();
  const order = String(form.get("order") ?? "");
  const note = String(form.get("note") ?? "").trim();
  if (!/^\d{1,18}$/.test(order) || !note || note.length > 2000) return "Enter a note up to 2,000 characters.";
  const { error } = await adminStore().from("store_order_notes").insert({ order_id: order, actor_id: actor.id, note });
  if (error) return "Unable to save the note.";
  revalidatePath("/admin/orders/" + order);
  return "Note saved.";
}
