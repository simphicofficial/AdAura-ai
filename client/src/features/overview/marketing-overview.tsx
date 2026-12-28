"use client";

import { ArrowRight } from "lucide-react";
import { OccasionIcon } from "@/components/icons";
import Link from "next/link";
import Image from "next/image";
import { useSyncExternalStore } from "react";
import type { components } from "@/server/api-schema";
import { campaignState, campaignStates, nextStep, statusLabel } from "@/features/campaigns/stages";
import { daysLabel } from "@/features/shared/format";
import { categoryFor, categories } from "./categories";
import { OverviewMonth } from "./summary";

type Campaign = components["schemas"]["CampaignSummary"];
type Brand = Partial<Record<"name" | "category" | "market" | "audience" | "products", string | null>>;
type Props = {
  name: string;
  storageKey: string;
  canCreate: boolean;
  brand: Brand | null;
  campaigns: Campaign[];
  partial: boolean;
  today?: string;
  occasions: { date: string; name: string }[];
  upcoming?: { name: string; days_remaining: number };
};

const metrics = [
  ["Drafts", "M4 5h16v14H4zM8 10h8M8 14h5"],
  ["In review", "M3 12l6 6L21 6M3 5h8"],
  ["Ready to launch", "M3 3l18 9-18 9 4-9zM7 12h14"],
  ["Published", "M4 20V4M4 20h16M8 15l4-5 3 2 5-7"],
] as const;

function bucket(c: Campaign) {
  if (["active", "paused", "completed"].includes(c.status)) return 3;
  if (campaignState(c) === "approval") return 1;
  if (c.status === "draft" && c.stage === "content_approved") return 2;
  return c.status === "draft" ? 0 : -1;
}

function stage(c: Campaign) {
  if (bucket(c) === 2) return "Ready to launch";
  return c.status === "draft" ? campaignStates[campaignState(c)] : statusLabel(c.status);
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function localSetup(raw: string | null) {
  try {
    const draft = JSON.parse(raw || "null");
    const text = (key: string) => typeof draft?.values?.[key] === "string" ? String(draft.values[key]).trim() : "";
    const products: string[] = Array.isArray(draft?.values?.products)
      ? draft.values.products.filter((v: unknown) => typeof v === "string") : [];
    return { complete: draft?.complete === true, owner: text("owner"), goal: text("goal"), brand: text("brand"), market: text("market"), audience: text("audience"), products };
  } catch {
    return null;
  }
}

const accessories: Record<string, string> = {
  Jewelry: "M3 9l5-6h8l5 6-9 12zM3 9h18M8 3l-1 6 5 12 5-12-1-6M7 9l5-6 5 6",
  Watches: "M8 6l1-5h6l1 5M8 18l1 5h6l1-5M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M12 8v4l3 1",
  "Other accessories": "M3 12l2-7h2m14 7-2-7h-2M2 12h8v3a4 4 0 0 1-8 0zM14 12h8v3a4 4 0 0 1-8 0zM10 13q2-2 4 0",
};

function Art({ category }: { category: string }) {
  const label = "Example artwork: " + category;
  if (Object.hasOwn(accessories, category)) return <svg viewBox="0 0 24 24" aria-label={label} role="img"><path d={accessories[category]} /></svg>;
  const photo = Object.hasOwn(categories, category) ? categories[category as keyof typeof categories].image : "sneakers";
  return <Image src={`/landing/${photo}-flat.webp`} alt={label} title={label} unoptimized width={440} height={550} />;
}

function Pipeline({ campaigns, category, canCreate }: Pick<Props, "campaigns" | "canCreate"> & { category: string }) {
  const first = campaigns[0];
  return (
    <section className="pipeline box">
      <div className="subhead"><h2>Campaigns</h2><Link href="/campaigns" className="text-link">View all →</Link></div>
      {!first ? (
        <div className="launch">
          <div>
            <h2>Plan your first campaign</h2>
            <p>Set an objective, choose an audience and decide what to spend.</p>
            {canCreate && <Link href="/campaigns/new" className="solid">Start a brief →</Link>}
          </div>
          <Art category={category} />
        </div>
      ) : campaigns.length === 1 ? (
        <div className="launch featured-single">
          <div>
            <span className="kicker">{stage(first)}</span>
            <h2>{first.name}</h2><p>{first.product_name || category}</p>
            <Link className="solid" href={nextStep(first).href ?? "/campaigns"}>
              {!canCreate || first.status !== "draft" ? "View campaign" : bucket(first) === 0 ? "Resume draft" : nextStep(first).label} →
            </Link>
          </div>
          <Art category={category} />
        </div>
      ) : campaigns.slice(0, 4).map(c => (
        <Link className="campaign-row" key={c.id} href={nextStep(c).href ?? "/campaigns"}>
          <Art category={category} /><strong>{c.name}</strong><span>{stage(c)}</span>↗
        </Link>
      ))}
    </section>
  );
}

export function MarketingOverview({ name, storageKey, canCreate, brand, campaigns, partial, today, occasions, upcoming }: Props) {
  const raw = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(storageKey); } catch { return null; }
  }, () => null);
  const setup = localSetup(raw);
  const firstName = (setup?.owner || name).trim().split(/\s+/)[0];
  const category = setup?.products[0] || (brand?.category ? categoryFor(brand.category) : "Footwear");
  const groups = campaigns.map(bucket);
  const published = groups.includes(3);
  const productStage = campaigns.find(c => c.stage === "creative_input");
  const launch = campaigns.find(c => bucket(c) === 2) ?? campaigns[0];
  const tasks = [
    ["Business details", Boolean(setup?.complete), canCreate ? "/onboarding" : null],
    ["Brand identity", Boolean(brand?.name || setup?.brand), "/brand"],
    ["Upload a product", published || campaigns.some(c => ["generating", "content_review", "content_approved"].includes(c.stage)), productStage ? nextStep(productStage).href : canCreate ? "/campaigns/new" : null],
    ["Connect an ad account", published, "/accounts"],
    ["Launch a campaign", published, launch ? nextStep(launch).href : canCreate ? "/campaigns/new" : null],
  ] as const;
  const done = tasks.filter(([, value]) => value).length;
  const details = [
    ["Objective", setup?.goal || "Drive sales"],
    ["Products", brand?.products || setup?.products.join(", ") || brand?.category],
    ["Market", brand?.market || setup?.market],
    ["Audience", brand?.audience || setup?.audience],
  ];
  const pending = campaigns.filter(c => c.status === "draft" || c.status === "review")
    .sort((a, b) => Number(bucket(b) === 1) - Number(bucket(a) === 1)).slice(0, 3);

  return (
    <div className="marketing comparison">
      <div className="dash-head">
        <div>
          <span className="kicker">Marketing workspace</span>
          <h1>{campaigns.length ? "Welcome back" : "Welcome"}{firstName ? <>, <em>{firstName}.</em></> : "."}</h1>
        </div>
        {canCreate && <Link className="solid" href="/campaigns/new">+ New campaign</Link>}
      </div>
      {upcoming && (
        <section aria-label="Upcoming occasion" className="occasion-notice">
          <span className="occasion-icon"><OccasionIcon /></span>
          <div>
            <span className="kicker">Upcoming occasion</span>
            <div className="occasion-title">
              <strong>{upcoming.name}</strong>
              <span>{daysLabel(upcoming.days_remaining)}</span>
            </div>
          </div>
          <Link aria-label="View calendar" href="/occasions">Open calendar <ArrowRight aria-hidden="true" /></Link>
        </section>
      )}
      {partial && <small>Showing the latest {campaigns.length} campaigns</small>}
      <section className="metrics" aria-label="Campaign summary">
        {metrics.map(([label, path], i) => (
          <div key={label}>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d={path} /></svg>
            <span>{label}</span><strong>{groups.filter(value => value === i).length}</strong>
          </div>
        ))}
      </section>
      <div className="desk">
        <Pipeline campaigns={campaigns} category={category} canCreate={canCreate} />
        <OverviewMonth today={today} occasions={occasions} />
        {done < tasks.length ? (
          <section className="ov-list">
            <div className="ov-heading"><h2>Getting started</h2><span>{done} of 5</span></div>
            <progress value={done} max={5} aria-label="Setup progress" />
            <div>
              {tasks.map(([label, complete, href]) => {
                const row = <><span>{complete ? "✓" : ""}</span>{label}<small>{complete ? "Done" : href ? "→" : "To do"}</small></>;
                const cls = complete ? "ov-task complete" : "ov-task";
                return href ? <Link key={label} href={href} className={cls}>{row}</Link> : <div key={label} className={cls}>{row}</div>;
              })}
            </div>
          </section>
        ) : (
          <section className="box next-actions">
            <div className="subhead"><h2>Next actions</h2><Link className="text-link" href="/occasions">View calendar →</Link></div>
            {!pending.length && <p>You’re all caught up. No campaigns need attention.</p>}
            {!pending.length && <>
              <Link className="todo" href="/performance"><span>01</span><div><strong>View performance</strong><small>Explore the demo report</small></div>→</Link>
              {canCreate && <Link className="todo" href="/campaigns/new"><span>02</span><div><strong>Plan your next campaign</strong><small>Start a new brief</small></div>→</Link>}
            </>}
            {pending.map((c, i) => <Link className="todo" href={nextStep(c).href ?? "/campaigns"} key={c.id}>
              <span>0{i + 1}</span><div><strong>{nextStep(c).label}</strong><small>{c.name}</small></div>→
            </Link>)}
          </section>
        )}
        <section className="box focus">
          <div className="subhead"><h2>Brand profile</h2><Link className="text-link" href="/brand">{canCreate ? "Edit profile" : "View profile"} →</Link></div>
          {details.map(([label, value]) => <div key={label} className="brand-detail">
            <span>{label}</span><strong title={value || undefined}>{value || (brand ? "Not set" : "Unavailable")}</strong>
          </div>)}
        </section>
      </div>
    </div>
  );
}
