"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

/** A sidebar link that marks the page the member is on. */
export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const current = usePathname() === href;
  return (
    <Link href={href} className={current ? "nav-item current" : "nav-item"} aria-current={current ? "page" : undefined}>
      {children}
    </Link>
  );
}

/** Sidebar at desktop widths; at 700 px and below it opens as a dismissible drawer. */
export function NavDrawer({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="menu-button"
        aria-expanded={open}
        aria-controls="workspace-nav"
        onClick={() => setOpen((value) => !value)}
      >
        Menu
      </button>
      <aside id="workspace-nav" className={open ? "sidebar open" : "sidebar"}>
        {open && (
          <button type="button" className="drawer-close" onClick={() => setOpen(false)}>
            Close menu
          </button>
        )}
        {children}
      </aside>
      {open && <div className="drawer-scrim" aria-hidden="true" onClick={() => setOpen(false)} />}
    </>
  );
}
