import Link from "next/link";

const billingCodes = new Set(["no_capacity", "insufficient_credits"]);

/** The way out when a refusal is about the plan's limits or credits. */
export function BillingHint({ code }: { code?: string }) {
  if (!billingCodes.has(code ?? "")) return null;
  return (
    <p>
      <Link href="/billing">See plans and credits</Link>
    </p>
  );
}
