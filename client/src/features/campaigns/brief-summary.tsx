import Image from "next/image";
import { categories, type Category } from "@/features/overview/categories";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { formatDay, formatMoney, objectiveLabels, PLACEMENT, presentationLabels, toMinor } from "@/features/shared/format";
import { photoStyles, type Brief } from "./brief";

/** The brief as it stands, beside the form. */
export function BriefSummary({ brief, occasions, category }: { brief: Brief; occasions: OccurrenceOut[] | null; category: Category }) {
  const art = categories[category];
  const style = photoStyles.find((s) => s.value === brief.presentation_mode) ?? photoStyles[0];
  const amount = toMinor(brief.budget);
  const occasion = occasions?.find((o) => `${o.occasion_id}|${o.occurrence}` === brief.occasion);
  const rows: [string, string][] = [
    ["Goal", objectiveLabels[brief.objective] ?? "—"],
    ["Photo style", presentationLabels[brief.presentation_mode] ?? "—"],
    ["Platform", PLACEMENT],
    ["Occasion", occasion?.name ?? "—"],
    ["Starts", brief.starts_on ? formatDay(brief.starts_on) : "—"],
  ];

  return (
    <aside aria-label="Live brief" className="min-w-0 self-start rounded-[20px] border border-border bg-[linear-gradient(165deg,var(--seashell),white_65%)] p-5 shadow-elevation @4xl:sticky @4xl:top-6">
      <div className="relative h-52 overflow-hidden rounded-[14px] bg-seashell">
        <Image src={`/landing/${art.image}${style.suffix}.webp`} alt="" fill sizes="(min-width: 1024px) 25vw, 100vw" className="object-cover" style={{ objectPosition: style.suffix ? "center" : art.position }} priority />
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
          <dt className="text-muted-foreground">{brief.budget_kind === "daily" ? "Daily budget" : "Lifetime budget"}</dt>
          <dd className="text-right text-xl font-semibold tracking-tight text-rusty-spice tabular-nums">{amount ? formatMoney(amount, brief.currency) : "—"}</dd>
        </div>
      </dl>
      <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">Drafting a plan uses 1 credit. No ads are published.</p>
    </aside>
  );
}
