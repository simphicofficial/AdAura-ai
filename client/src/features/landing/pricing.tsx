import { StartLink } from "./session-links";

/**
 * The plans checkout actually offers: the active catalogue (migration 20261216122821, D52).
 * Its prices are placeholders until the owner's cost calculation; change them here with it.
 */
const plans = [
  { name: "Starter", for: "For your first collection.", price: "19", credits: "100", campaigns: "3", accounts: "1" },
  { name: "Growth", for: "For regular product launches.", price: "49", credits: "400", campaigns: "10", accounts: "3", featured: true },
];

/** Each plan has its own set of curved threads. */
function Threads({ tier }: { tier: number }) {
  const bend = 62 + tier * 35;
  return (
    <svg className="price-thread" viewBox="0 0 230 110" aria-hidden="true">
      {Array.from({ length: 26 }, (_, i) => (
        <path key={i} d={`M ${12 + i * 5} -6 C ${bend} ${103 - i * 4} ${154 + i * 2} ${i * 4 - 53} 236 ${24 + i * 3.1}`} />
      ))}
    </svg>
  );
}

const Mark = ({ d }: { d: string }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <path d={d} />
  </svg>
);

export function Pricing() {
  return (
    <div className="price-grid">
      {plans.map((plan, tier) => (
        <article key={plan.name} className={plan.featured ? "featured" : undefined}>
          <Threads tier={tier} />
          <h3>
            {plan.name}
            {plan.featured && <small>Recommended</small>}
          </h3>
          <p>{plan.for}</p>
          <div className="price-rate">
            <span>USD</span> <strong>{plan.price}</strong> / month
          </div>
          <StartLink className="btn">
            Get started <Mark d="M4 12h16m-6-6 6 6-6 6" />
          </StartLink>
          <ul>
            <li>
              <Mark d="m13 2-9 12h7l-1 8 10-13h-8z" />
              Monthly credits<b>{plan.credits}</b>
            </li>
            <li>
              <Mark d="M3 10v4l16 5V5zM6 15l2 6h4l-2-5M22 10v4" />
              Campaigns<b>{plan.campaigns}</b>
            </li>
            <li>
              <Mark d="M2 7a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3zM11 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0M5 16q4-5 8 0m2-7h3m-3 4h3" />
              Ad accounts<b>{plan.accounts}</b>
            </li>
          </ul>
        </article>
      ))}
    </div>
  );
}
