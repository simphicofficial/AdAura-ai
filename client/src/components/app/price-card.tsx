import type { ReactNode } from "react";
import { PlanAccountsIcon, PlanCampaignsIcon, PlanCreditsIcon } from "@/components/icons";
import "./price-card.css";

/** The words for each plan, shared by the landing page and Billing. */
export const planWords = {
  starter: "For your first collection.",
  growth: "For regular product launches.",
  scale: "For teams managing multiple brands.",
} as const;

/** The plan AdAura recommends to someone who has none. */
export const RECOMMENDED = "Growth";

/** The plan without a fixed price or limits, agreed with each customer (D73). */
export const customPlan = { name: "Scale", description: planWords.scale, amount: "Custom", limits: ["Custom", "Custom", "Custom"] as Limits };

/** Monthly credits, campaigns and ad accounts. */
export type Limits = [credits: string, campaigns: string, accounts: string];

const limitRows = [
  ["Monthly credits", PlanCreditsIcon],
  ["Campaigns", PlanCampaignsIcon],
  ["Ad accounts", PlanAccountsIcon],
] as const;

type Props = {
  /** Its place in the row, which bends the threads differently on each card. */
  tier: number;
  name: string;
  description: string;
  badge?: string;
  /** Without a currency the amount stands alone, such as "Custom". */
  currency?: string;
  amount: string;
  limits: Limits;
  /** The one dark card of the row. */
  featured?: boolean;
  /** A link or button with the class "btn". */
  children: ReactNode;
};

export function PriceCard({ tier, name, description, badge, currency, amount, limits, featured, children }: Props) {
  const bend = 62 + tier * 35;
  return (
    <article aria-label={`${name} plan`} className={featured ? "featured" : undefined}>
      <svg className="price-thread" viewBox="0 0 230 110" aria-hidden="true">
        {Array.from({ length: 26 }, (_, i) => (
          <path key={i} d={`M ${12 + i * 5} -6 C ${bend} ${103 - i * 4} ${154 + i * 2} ${i * 4 - 53} 236 ${24 + i * 3.1}`} />
        ))}
      </svg>
      <h3>
        {name}
        {badge && <small>{badge}</small>}
      </h3>
      <p>{description}</p>
      <div className="price-rate">
        {currency && <span>{currency}</span>} <strong>{amount}</strong> {currency && "/ month"}
      </div>
      {children}
      <ul>
        {limitRows.map(([label, Icon], i) => (
          <li key={label}>
            <Icon size={18} />
            {label}
            <b>{limits[i]}</b>
          </li>
        ))}
      </ul>
    </article>
  );
}
