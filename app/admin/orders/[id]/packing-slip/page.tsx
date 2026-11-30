import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin-auth";
import { adminStore, uuidPattern } from "@/lib/admin-store";
import { getOrder } from "@/lib/orders-db";
import { PrintButton } from "../OrderTools";

export const dynamic = "force-dynamic";
export const metadata = { title: "Packing slip | JihadForge", robots: { index: false, follow: false } };

export default async function PackingSlip({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const order = await getOrder((await params).id);
  if (!order) notFound();
  const items = Array.isArray(order.items) ? order.items : [];
  const identifiers = items.flatMap(item => item.variantId && uuidPattern.test(item.variantId) ? [item.variantId] : []);
  const variants = identifiers.length ? await adminStore().from("product_variants").select("id,sku").in("id", identifiers) : null;
  const sku = new Map(variants?.data?.map(variant => [variant.id, variant.sku]));
  const address = order.shipping_address?.address;
  return <article className="mx-auto max-w-3xl bg-white p-5 text-black sm:p-10 print:max-w-none print:p-0">
    <style>{'@media print { @page { size: letter; margin: 0.6in; } tr { break-inside: avoid; } }'}</style>
    <PrintButton />
    <header className="border-b-2 border-black pb-4"><p className="font-bold tracking-widest">JIHADFORGE</p>
      <h1 className="text-3xl font-bold">Packing slip</h1>
      <p>Order #{order.id} · {new Date(order.created_at).toLocaleDateString("en-US", { timeZone: "America/New_York" })}</p>
    </header>
    <address className="my-5 not-italic"><strong>Ship to</strong>
      <p>{order.shipping_address?.name || order.customer_name || "Recipient unavailable"}</p>
      {address ? <><p>{address.line1}</p><p>{address.line2}</p><p>{[address.city, address.state, address.postal_code].filter(Boolean).join(" ")}</p><p>{address.country}</p></> : <p>Shipping address unavailable</p>}
    </address>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead><tr>{["Item", "Color", "Size", "SKU", "Quantity"].map(col => <th className="border-b p-2" key={col} scope="col">{col}</th>)}</tr></thead>
      <tbody>{items.map((item, index) => <tr key={index}>
        {[item.name, item.color, item.size, sku.get(item.variantId), item.quantity].map((value, col) => <td key={col} className="border-b p-2">{value ?? "—"}</td>)}
      </tr>)}</tbody>
    </table></div>
  </article>;
}
