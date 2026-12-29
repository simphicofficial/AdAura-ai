import Link from "next/link";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { refOf } from "./calendar-model";

/** Starts a campaign that already carries the occasion. */
export function PlanCampaignLink({ occasion, className }: { occasion: OccurrenceOut; className: string }) {
  return (
    <Link className={className} href={`/campaigns/new?occasion=${encodeURIComponent(refOf(occasion))}`}>
      Plan a campaign →
    </Link>
  );
}
