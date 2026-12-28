import Image from "next/image";
import { categories, type Category } from "@/features/overview/categories";
import type { BriefOut, OccurrenceOut } from "@/features/shared/api-types";
import { formatDay, formatMoney, objectiveLabels, PLACEMENT, presentationLabels, toMinor } from "@/features/shared/format";
import { occasionRef, photoStyles, type Brief } from "./brief";

type Props = {
  brief: Brief;
  occasions: OccurrenceOut[] | null;
  category: Category;
  /** The campaign's current plan. Its dates and budget are shown in place of the planning fields. */
  plan?: BriefOut;
};

/** The brief as it stands, beside the form. */
export function BriefSummary({ brief, occasions, category, plan }: Props) {
  const art = categories[category];
  const style = photoStyles.find((s) => s.value === brief.presentation_mode) ?? photoStyles[0];
  const amount = plan ? plan.budget.amount_minor : toMinor(brief.budget);
  const currency = plan ? plan.budget.currency : brief.currency;
  const daily = (plan ? plan.budget.kind : brief.budget_kind) === "daily";
  const occasion = plan ? plan.occasion : occasions?.find((o) => occasionRef(o) === brief.occasion);
  const starts = plan ? plan.starts_on : brief.starts_on;
  const rows: [string, string][] = [
    ["Goal", objectiveLabels[brief.objective] ?? "—"],
    ["Photo style", presentationLabels[brief.presentation_mode] ?? "—"],
    ["Platform", PLACEMENT],
    ["Occasion", occasion?.name ?? "—"],
    ["Starts", starts ? formatDay(starts) : "—"],
    ...(plan ? [["Duration", plan.days === 1 ? "1 day" : `${plan.days} days`] as [string, string]] : []),
    ...(plan && daily ? [["Daily budget", formatMoney(plan.budget.amount_minor, currency)] as [string, string]] : []),
  ];

  return (
    <aside aria-label="Live brief" className="min-w-0 self-start rounded-[20px] border border-border bg-[linear-gradient(165deg,var(--seashell),white_65%)] p-5 shadow-elevation @4xl:sticky @4xl:top-6">
      <div className="relative aspect-[1.13] max-h-[340px] overflow-hidden rounded-[14px] bg-seashell">
        <Image src={category === "Clothing" && !style.suffix ? "/sample/studio.webp" : `/landing/${art.image}${style.suffix}.webp`} alt="" fill sizes="(min-width: 1024px) 25vw, 100vw" className={style.suffix ? "object-contain" : "object-cover"} style={{ objectPosition: style.suffix ? "center" : category === "Clothing" ? "center 8%" : art.position }} priority />
        <span className="absolute bottom-3 left-3 rounded-full bg-white/90 px-3 py-1 text-xs font-medium">Example · {category}</span>
      </div>
      <p className="mt-5 text-[11px] font-semibold tracking-[0.14em] text-rusty-spice uppercase">Live brief</p>
      <h2 className="mt-1 text-[1.4375rem] leading-tight font-semibold tracking-tight break-words">{brief.name.trim() || "Untitled campaign"}</h2>
      <p className="mt-1 mb-2 border-b border-border pb-4 text-sm break-words text-muted-foreground">{brief.product_name.trim() || category}</p>
      <dl className="text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium break-words">{value}</dd>
          </div>
        ))}
        <div className="mt-2 flex items-baseline justify-between gap-4 border-t border-border pt-4">
          <dt className="text-muted-foreground">{plan ? "Total budget" : daily ? "Daily budget" : "Lifetime budget"}</dt>
          <dd className="text-right text-xl font-semibold tracking-tight text-rusty-spice tabular-nums">{plan ? formatMoney(plan.total_minor, currency) : amount ? formatMoney(amount, currency) : "—"}</dd>
        </div>
      </dl>
      <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">{plan ? "Looking at the plan is free. A new draft uses 1 credit." : "Drafting a plan uses 1 credit. No ads are published."}</p>
    </aside>
  );
}
