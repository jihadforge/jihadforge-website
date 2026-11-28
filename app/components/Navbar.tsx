"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { useCart } from "../CartProvider";

const links = [
  { href: "/#shop", label: "Shop" },
  { href: "/#about", label: "About" },
  { href: "/contact", label: "Contact" },
];

export default function Navbar() {
  const { cartCount } = useCart();
  const pathname = usePathname();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuOpen = openPath === pathname && openPath !== null;

  function closeMenu() {
    setOpenPath(null);
  }

  return (
    <header
      className="sticky top-0 z-50 border-b border-white/10 bg-[#080808]/95 text-white backdrop-blur"
      onKeyDown={(event) => {
        if (menuOpen && event.key === "Escape") {
          closeMenu();
          button.current?.focus();
        }
      }}
    >
      <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-2 px-4 py-3 sm:px-8 md:py-5 lg:px-12">
        <Link
          href="/"
          onClick={closeMenu}
          className="text-base font-black uppercase tracking-[0.13em] sm:text-xl sm:tracking-[0.18em]"
        >
          JihadForge
        </Link>

        <nav aria-label="Main navigation" className="hidden items-center gap-8 md:flex">
          {links.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              className="text-xs font-bold uppercase tracking-[0.18em] text-white/60 transition hover:text-white"
            >
              {label}
            </Link>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/cart"
            onClick={closeMenu}
            className="inline-flex min-h-11 items-center border border-white/20 px-3 py-3 text-[10px] font-bold uppercase tracking-[0.12em] transition hover:border-white hover:bg-white hover:text-black md:px-4 md:text-xs md:tracking-[0.18em]"
          >
            Cart ({cartCount})
          </Link>
          <button
            ref={button}
            type="button"
            aria-label={menuOpen ? "Close navigation" : "Open navigation"}
            aria-controls="mobile-navigation"
            aria-expanded={menuOpen}
            onClick={() => setOpenPath(menuOpen ? null : pathname)}
            className="grid size-11 place-items-center border border-white/20 transition hover:border-white md:hidden"
          >
            {menuOpen ? <X size={19} aria-hidden /> : <Menu size={19} aria-hidden />}
          </button>
        </div>
      </div>

      <div
        id="mobile-navigation"
        inert={!menuOpen}
        className={
          "absolute inset-x-0 top-full grid bg-[#080808] shadow-xl transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none md:hidden " +
          (menuOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")
        }
      >
        <div className="min-h-0 overflow-hidden">
          <nav aria-label="Mobile navigation" className="divide-y divide-white/10 border-t border-white/10 px-4 py-2 sm:px-8">
            {links.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                onClick={closeMenu}
                className="flex min-h-12 items-center px-2 text-sm font-semibold uppercase tracking-[0.16em] text-white/80 transition hover:bg-white/5 hover:text-white focus-visible:outline-offset-[-2px]"
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </header>
  );
}
