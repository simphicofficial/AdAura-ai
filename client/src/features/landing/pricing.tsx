import { customPlan, planWords, PriceCard, RECOMMENDED, type Limits } from "@/components/app/price-card";
import { Icon } from "./icons";
import { StartLink } from "./session-links";

/**
 * The plans checkout actually offers: the active catalogue (migration 20261216122821, D52), then the custom one.
 * The prices are placeholders until the owner's cost calculation; change them here with the catalogue.
 */
const plans: { name: string; description: string; currency?: string; amount: string; limits: Limits }[] = [
  { name: "Starter", description: planWords.starter, currency: "USD", amount: "19", limits: ["100", "3", "1"] },
  { name: "Growth", description: planWords.growth, currency: "USD", amount: "49", limits: ["400", "10", "3"] },
  customPlan,
];

export function Pricing() {
  return (
    <div className="price-grid">
      {plans.map((plan, tier) => {
        const featured = plan.name === RECOMMENDED;
        return (
          <PriceCard key={plan.name} tier={tier} {...plan} featured={featured} badge={featured ? "Recommended" : undefined}>
            <StartLink className="btn" aria-label={`Get started with ${plan.name}`}>
              Get started <Icon name="arrow" size={18} />
            </StartLink>
          </PriceCard>
        );
      })}
    </div>
  );
}
