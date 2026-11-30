export const reportRanges = {
  today: "Today", week: "Last 7 days", month30: "Last 30 days",
  month: "This month", year: "This year", all: "All time", custom: "Custom range",
};

function dateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return null;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? value : null;
}

export function orderFilters(input: Record<string, string | string[] | undefined>, now = new Date()) {
  const read = (name: string) => typeof input[name] === "string" ? input[name] : "";
  const requested = read("range");
  const range = Object.hasOwn(reportRanges, requested) ? requested as keyof typeof reportRanges : "all";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const daysAgo = (days: number) => new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);
  const starts = { today, week: daysAgo(6), month30: daysAgo(29), month: today.slice(0, 7) + "-01", year: today.slice(0, 4) + "-01", all: null, custom: dateOnly(read("start")) };
  const start = starts[range];
  const end = range === "custom" ? dateOnly(read("end")) : range === "all" ? null : today;
  const status = read("status");
  return { range, start, end, invalid: range === "custom" && (!start || !end || start > end),
    status: ["pending", "shipped", "delivered"].includes(status) ? status : null,
    search: read("search").trim().slice(0, 150) || null };
}

export type ReportFilters = ReturnType<typeof orderFilters>;
type FinancialRow = {
  subtotal_amount: number | null; discount_amount?: number | null; shipping_amount: number | null;
  tax_amount: number | null; total_amount: number | null;
};

export function orderAmounts(order: FinancialRow) {
  const { subtotal_amount: subtotal, shipping_amount: shipping, tax_amount: tax, total_amount: total } = order;
  const inferred = subtotal !== null && shipping !== null && tax !== null && total !== null ?
    subtotal + shipping + tax - total : null;
  const recorded = order.discount_amount;
  const discount = inferred !== null && inferred >= 0 && inferred <= (subtotal ?? 0) &&
    (!recorded || recorded === inferred) ? inferred : inferred === null && (recorded ?? 0) > 0 ? recorded! : null;
  return { subtotal, discount, merchandise: subtotal !== null && discount !== null ? subtotal - discount : null, shipping, tax, total };
}

export function csvCell(input: string | number | null | undefined) {
  let value = String(input ?? "");
  if (typeof input === "string" && /^\s*[=+\-@]|^[\t\r\n]/.test(value)) value = "'" + value;
  return '"' + value.replaceAll('"', '""') + '"';
}
