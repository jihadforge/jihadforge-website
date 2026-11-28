import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-[70vh] place-items-center bg-[#080808] px-5 py-20 text-white sm:px-8">
      <div className="w-full max-w-xl border border-white/15 bg-[#0d0d0d] px-6 py-12 text-center sm:px-12">
        <p className="text-xs font-bold tracking-[0.3em] text-white/60">404</p>
        <h1 className="mt-4 text-4xl font-bold uppercase tracking-tight sm:text-5xl">
          Page not found
        </h1>
        <p className="mt-4 text-base leading-7 text-white/65">
          This page may have moved or the link may be out of date.
        </p>
        <Link
          href="/#shop"
          className="mt-8 inline-flex min-h-12 items-center justify-center bg-white px-6 text-xs font-bold uppercase tracking-[0.16em] text-black transition hover:bg-white/80"
        >
          Shop JihadForge
        </Link>
      </div>
    </main>
  );
}
