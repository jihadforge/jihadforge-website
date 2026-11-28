"use server";

import { requireAdmin } from "@/lib/admin-auth";

import { sendShippingConfirmation } from "@/lib/shipping-confirmation";
import { revalidatePath } from "next/cache";
import {
  updateOrderStatus,
  updateOrderTracking,
} from "@/lib/orders-db";

export async function changeOrderStatus(
  formData: FormData
) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");

  if (!id) {
    throw new Error("Missing order ID.");
  }

  if (
    status !== "pending" &&
    status !== "shipped" &&
    status !== "delivered"
  ) {
    throw new Error("Invalid fulfillment status.");
  }

  await updateOrderStatus(id, status);

  revalidatePath("/admin");
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${id}`);
}

export async function saveOrderTracking(
  formData: FormData
) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "").trim();

  const shippingCarrier = String(
    formData.get("shippingCarrier") ?? ""
  ).trim();

  const trackingNumber = String(
    formData.get("trackingNumber") ?? ""
  ).trim();

  if (!id) {
    throw new Error("Missing order ID.");
  }

  if (!["USPS", "UPS", "FedEx", "DHL", "Other"].includes(shippingCarrier)) {
    throw new Error(
      "Please select a shipping carrier."
    );
  }

  if (!/^[a-z0-9][a-z0-9 -]{2,79}$/i.test(trackingNumber)) {
    throw new Error(
      "Please enter a tracking number."
    );
  }

  const supabase = await updateOrderTracking(id, shippingCarrier, trackingNumber);

  try {
    await sendShippingConfirmation(supabase, id);
  } catch {
    console.error("Shipping confirmation queued for retry:", id);
  }

  revalidatePath("/admin");
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${id}`);
}