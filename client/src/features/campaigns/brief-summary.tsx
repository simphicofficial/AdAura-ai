import Image from "next/image";
import type { Category } from "@/features/overview/categories";
import { formatDay, formatMoney, objectiveLabels, presentationLabels } from "@/features/shared/format";
import type { Brief } from "./brief";
import { stylePhoto } from "./sample-photo";

type Props = {
  brief: Brief;
  category: Category;
  currency: string;
  /** The campaign's own main photo, once there is one. */
  photo?: string | null;
  note: string;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The brief as it stands, beside the form. */
export function BriefSummary({ brief, category, currency, photo, note }: Props) {
  const sample = stylePhoto(brief.product_name, category, brief.presentation_mode);
  const days = Number(brief.days);
  const budget = Number(brief.budget);
  const money = (amount: number) => formatMoney(amount * 100, currency);
  const daysValid = Number.isInteger(days) && days >= 1 && days <= 365;
  const budgetValid = Number.isInteger(budget) && budget >= 1;
  const lifetime = brief.budget_kind === "lifetime";
  const rows: [string, string][] = [
    ["Goal", objectiveLabels[brief.objective] ?? "—"],
    ["Creative", presentationLabels[brief.presentation_mode] ?? "—"],
    ["Platform", brief.platform || "—"],
    ["Starts", DAY.test(brief.starts_on) ? formatDay(brief.starts_on) : "—"],
    ["Duration", daysValid ? `${days} ${days === 1 ? "day" : "days"}` : "—"],
    [`${lifetime ? "Lifetime" : "Daily"} budget`, budgetValid ? money(budget) : "—"],
    ["Total budget", budgetValid && (lifetime || daysValid) ? money(lifetime ? budget : budget * days) : "—"],
  ];
  return (
    <aside aria-label="Live brief" className="live-brief">
      <div className="summary-art">
        {photo ? (
          // Signed links change on every visit and cannot go through the image optimizer.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="Your main product photo" className="shot" />
        ) : (
          <Image src={sample.src} alt="" width={640} height={800} className={sample.className} priority />
        )}
        <span>{photo ? "Main photo" : "Sample image"}</span>
      </div>
      <small>Live brief</small>
      <h2>{brief.name.trim() || "Untitled campaign"}</h2>
      <p className="summary-product">{brief.product_name.trim() || category}</p>
      {rows.map(([label, value]) => (
        <div key={label} className="stat">
          {label}
          <strong>{value}</strong>
        </div>
      ))}
      <p className="note">{note}</p>
    </aside>
  );
}
