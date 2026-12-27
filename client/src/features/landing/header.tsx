"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { TwinLogo } from "@/components/brand/twin-logo";
import { Icon, type paths } from "./icons";
import { show, type Show } from "./show";

type NavLink = { label: string; note?: string; icon: keyof typeof paths; href: string; show?: Show };
type Menu = { name: string; groups: { title: string; links: NavLink[] }[]; feature?: boolean };

const menus: (Menu | { name: string; href: string })[] = [
  {
    name: "Platform",
    feature: true,
    groups: [
      {
        title: "Creative studio",
        links: [
          { label: "Product photography", note: "From flat lay to campaign", icon: "camera", href: "#studio", show: { panel: 0 } },
          { label: "Models & backgrounds", note: "Style a product on a model", icon: "person", href: "#workflow" },
          { label: "Ad copy", note: "Captions, headlines and calls to action", icon: "pen", href: "#platform", show: { tab: "ads" } },
        ],
      },
      {
        title: "Campaigns",
        links: [
          { label: "Campaign planning", note: "Set goals and allocate spend", icon: "calendar", href: "#studio", show: { panel: 2 } },
          { label: "Audience targeting", note: "Define who you want to reach", icon: "person", href: "#platform", show: { tab: "brand" } },
          { label: "Scheduling", note: "Plan your Facebook Feed dates", icon: "calendar", href: "#platform", show: { tab: "publish" } },
        ],
      },
      {
        title: "AI & insights",
        links: [
          { label: "Campaign score", note: "Review recommendations before launch", icon: "sparkle", href: "#studio", show: { panel: 3 } },
          { label: "Performance", note: "Explore spend and clicks", icon: "chart", href: "#platform", show: { tab: "performance" } },
          { label: "Campaign dashboard", note: "Manage drafts and active ads", icon: "book", href: "#studio", show: { panel: 4 } },
        ],
      },
    ],
  },
  {
    name: "Solutions",
    groups: [
      {
        title: "By product",
        links: [
          { label: "Clothing", icon: "image", href: "#campaigns", show: { look: 2 } },
          { label: "Footwear", icon: "camera", href: "#campaigns", show: { look: 1 } },
          { label: "Bags", icon: "bag", href: "#campaigns", show: { look: 0 } },
          { label: "Jewelry & accessories", icon: "sparkle", href: "#faq", show: { question: 0 } },
        ],
      },
      {
        title: "By business",
        links: [
          { label: "Independent sellers", icon: "bag", href: "#workflow" },
          { label: "Fashion brands", icon: "person", href: "#platform", show: { tab: "brand" } },
          { label: "Marketing teams", icon: "book", href: "#pricing" },
        ],
      },
      {
        title: "By goal",
        links: [
          { label: "Create product photos", icon: "camera", href: "#studio", show: { panel: 0 } },
          { label: "Launch a collection", icon: "calendar", href: "#workflow" },
          { label: "Improve ad performance", icon: "chart", href: "#platform", show: { tab: "performance" } },
        ],
      },
    ],
  },
  { name: "Gallery", href: "#campaigns" },
  {
    name: "Resources",
    groups: [
      {
        title: "Learn AdAura",
        links: [
          { label: "How it works", icon: "book", href: "#workflow" },
          { label: "Product tour", icon: "image", href: "#platform" },
          { label: "Photo guidelines", icon: "camera", href: "#faq", show: { question: 2 } },
          { label: "Credit guide", icon: "sparkle", href: "#faq", show: { question: 5 } },
          { label: "FAQs", icon: "pen", href: "#faq" },
        ],
      },
    ],
  },
  { name: "Pricing", href: "#pricing" },
];

export function LandingHeader() {
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const header = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(null);
    setMobile(false);
  };

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 32);
    const outside = (event: Event) => {
      if (!header.current?.contains(event.target as Node)) close();
    };
    const narrow = window.matchMedia("(max-width: 880px)");
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("click", outside);
    document.addEventListener("focusin", outside);
    narrow.addEventListener("change", close);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("click", outside);
      document.removeEventListener("focusin", outside);
      narrow.removeEventListener("change", close);
    };
  }, []);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (open) {
      document.getElementById(`nav-button-${open}`)?.focus();
      setOpen(null);
    } else if (mobile) {
      setMobile(false);
      menuButton.current?.focus();
    }
  }

  const follow = (link?: Show) => {
    if (link) show(link);
    close();
  };

  return (
    <header ref={header} onKeyDown={onKeyDown} className={[scrolled && "scrolled", open && "expanded", mobile && "mobile-open"].filter(Boolean).join(" ")}>
      <div className="wrap bar">
        <TwinLogo href="#top" className="logo" />
        <nav id="links" aria-label="Main navigation" className={mobile ? "open" : undefined}>
          {menus.map((menu) =>
            "href" in menu ? (
              <a key={menu.name} href={menu.href} onClick={close}>
                {menu.name}
              </a>
            ) : (
              <div className="nav-drop" key={menu.name}>
                <button type="button" id={`nav-button-${menu.name}`} aria-expanded={open === menu.name} aria-controls={`nav-${menu.name}`} onClick={() => setOpen(open === menu.name ? null : menu.name)}>
                  {menu.name}
                </button>
                <div id={`nav-${menu.name}`} className="nav-panel" hidden={open !== menu.name}>
                  {menu.groups.map((group) => (
                    <div className="nav-group" key={group.title}>
                      <strong>{group.title}</strong>
                      {group.links.map((link) => (
                        <a key={link.label} href={link.href} onClick={() => follow(link.show)}>
                          <Icon name={link.icon} />
                          <span>
                            {link.label}
                            {link.note && <small>{link.note}</small>}
                          </span>
                        </a>
                      ))}
                    </div>
                  ))}
                  {menu.feature && (
                    <a href="#campaigns" className="nav-feature" onClick={close}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- decorative, shown only while the menu is open */}
                      <img src="/landing/saffron.webp" alt="" loading="lazy" />
                      <span>Explore the gallery ↗</span>
                    </a>
                  )}
                </div>
              </div>
            ),
          )}
        </nav>
        <div className="actions">
          <Link href="/sign-in">Sign in</Link>
          <Link className="btn" href="/sign-up">
            Get started <Icon name="arrow" size={19} />
          </Link>
          <button ref={menuButton} type="button" id="menu" aria-label="Toggle navigation" aria-expanded={mobile} aria-controls="links" onClick={() => { setOpen(null); setMobile(!mobile); }}>
            {mobile ? "×" : "☰"}
          </button>
        </div>
      </div>
    </header>
  );
}
