import ReportDates from "./ReportDates";
import { orderAmounts, type ReportFilters } from "@/lib/order-report";
import type { Order } from "@/lib/orders-db";

export default function SalesReport({ orders, filters }: { orders: Order[]; filters: ReportFilters }) {
  const groups = new Map<string, Order[]>();
  for (const order of orders) {
    const currency = order.currency?.toUpperCase() ?? "UNKNOWN";
    const group = groups.get(currency);
    if (group) group.push(order);
    else groups.set(currency, [order]);
  }
  return <section className="mb-6 space-y-4 rounded-lg border bg-white p-4">
    <h2 className="text-xl font-semibold">Sales report</h2>
    <form className="space-y-2"><ReportDates filters={filters} />
      <button className="rounded bg-black px-4 py-2 text-white">Apply dates</button>
    </form>
    <p className="text-sm">Genuine orders: {orders.length}. Dates are inclusive in America/New_York. Reports include settled live sessions with recorded inventory deduction. Unverified legacy sessions are excluded pending owner review.</p>
    {!groups.size && <p>No qualifying orders in this period.</p>}
    {[...groups].map(([currency, rows]) => {
      const amounts = rows.map(orderAmounts);
      const sum = (key: keyof ReturnType<typeof orderAmounts>) =>
        amounts.some(row => row[key] === null) ? null : amounts.reduce((total, row) => total + (row[key] ?? 0), 0);
      const format = (value: number | null) => {
        if (value === null) return "Incomplete records";
        if (currency !== "USD") return currency + " " + value + " minor units";
        return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value / 100);
      };
      const total = sum("total");
      const metrics = [
        ["Merchandise subtotal", sum("subtotal")], ["Discounts", sum("discount")],
        ["Discount-adjusted merchandise sales", sum("merchandise")], ["Shipping collected", sum("shipping")],
        ["Sales tax collected", sum("tax")], ["Total customer payments", total],
        ["Average order value", total === null ? null : Math.round(total / rows.length)],
      ] as const;
      return <div key={currency}><h3 className="font-semibold">{currency} · {rows.length} orders</h3>
        <dl className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{metrics.map(([label, amount]) => <div key={label} className="rounded border p-3">
          <dt className="text-sm">{label}</dt><dd className="font-semibold">{format(amount)}</dd></div>)}</dl></div>;
    })}
    <p className="text-xs text-neutral-600">Refunds, payment fees, costs and other expenses are outside this report. Sales tax is shown separately.</p>
  </section>;
}
