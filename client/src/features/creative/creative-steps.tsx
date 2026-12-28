import Link from "next/link";
import { PersonStanding, Scan, Shirt } from "lucide-react";

export type CreativeStep = "products" | "model" | "fitting";

const steps = [
  { id: "products", label: "Product", icon: Shirt },
  { id: "model", label: "Model", icon: PersonStanding },
  { id: "fitting", label: "Fitting", icon: Scan },
] as const;

/** The parts of the Photos step. A product-only campaign has just its photos, so it needs no tabs (UI contract 06a). */
export function CreativeSteps({ campaignId, onModel, current }: { campaignId: string; onModel: boolean; current: CreativeStep }) {
  if (!onModel) return null;
  return (
    <nav aria-label="Photo steps" className="creative-tabs">
      {steps.map(({ id, label, icon: Icon }) => (
        <Link key={id} href={`/campaigns/${campaignId}/${id}`} aria-current={current === id ? "step" : undefined}>
          <Icon className="size-4" strokeWidth={1.75} />
          {label}
        </Link>
      ))}
    </nav>
  );
}
