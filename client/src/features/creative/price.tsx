import Link from "next/link";
import type { QuoteOut } from "@/features/shared/api-types";

export const credits = (count: number) => `${count} ${count === 1 ? "credit" : "credits"}`;

/** Under a paid button that cannot be used: why not, and the way out. */
export function PriceNote({ quote }: { quote: Pick<QuoteOut, "affordable" | "available"> | null }) {
  if (!quote) return <>The price cannot be read right now. Reload to try again.</>;
  if (quote.affordable) return null;
  return (
    <>
      You have {credits(quote.available)}.{" "}
      <Link href="/billing" className="font-medium underline underline-offset-2">
        See plans and credits
      </Link>
    </>
  );
}
