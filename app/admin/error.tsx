"use client";

export default function AdminError({ reset }: { reset: () => void }) {
  return <section className="space-y-3 rounded-lg border bg-white p-5">
    <h2 className="text-xl font-semibold">The admin page couldn’t load</h2>
    <p role="alert">Refresh the current data before retrying any changes.</p>
    <button className="rounded border px-4 py-2" onClick={reset}>Try again</button>
  </section>;
}
