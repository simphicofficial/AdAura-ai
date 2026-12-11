import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page";
import { BillingScreen, type BillingState } from "@/features/billing/billing-screen";
import { PreviewNotice } from "@/features/preview/preview-notice";

export const metadata: Metadata = { title: "Billing" };

type SearchParams = Promise<{ state?: string }>;

const states: { id: BillingState | "viewer"; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "pending", label: "Waiting for Paddle" },
  { id: "empty", label: "Out of credits" },
  { id: "readonly", label: "Renewal failed" },
  { id: "viewer", label: "As an Editor" },
];

export default async function BillingPage({ searchParams }: { searchParams: SearchParams }) {
  const { state } = await searchParams;
  const current = states.find((s) => s.id === state)?.id ?? "active";
  return (
    <>
      <PageHeader eyebrow="Settings" title="Billing" description="Your plan, this month's credits and what each action costs." />
      <PreviewNotice current={current} states={states.map((s) => ({ ...s, href: s.id === "active" ? "/billing" : `/billing?state=${s.id}` }))} />
      <BillingScreen key={current} initial={current === "viewer" ? "active" : current} canManage={current !== "viewer"} />
    </>
  );
}
