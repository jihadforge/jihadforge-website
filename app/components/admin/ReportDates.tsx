import { reportRanges, type ReportFilters } from "@/lib/order-report";

export default function ReportDates({ filters }: { filters: ReportFilters }) {
  return (
    <div className="flex flex-wrap gap-3 text-sm">
      <label>Period <select name="range" defaultValue={filters.range} className="rounded border p-2">
        {Object.entries(reportRanges).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Custom start <input type="date" name="start" defaultValue={filters.range === "custom" ? filters.start ?? "" : ""} className="rounded border p-2" /></label>
      <label>Custom end <input type="date" name="end" defaultValue={filters.range === "custom" ? filters.end ?? "" : ""} className="rounded border p-2" /></label>
      {filters.invalid && <p role="alert">Choose a valid custom start and end date.</p>}
    </div>
  );
}
