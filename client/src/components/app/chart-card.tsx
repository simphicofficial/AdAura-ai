import type { ReactNode } from "react";
import { SectionCard } from "@/components/app/surface";

/** A titled card for a Recharts chart. With no data it says so instead of drawing an empty axis. */
export function ChartCard({ title, titleId, action, empty, emptyText = "No data for this period yet.", children }: { title: string; titleId: string; action?: ReactNode; empty: boolean; emptyText?: string; children: ReactNode }) {
  return (
    <SectionCard title={title} titleId={titleId} action={action}>
      {empty ? <p className="grid min-h-48 place-items-center rounded-xl bg-bright-snow text-sm text-muted-foreground">{emptyText}</p> : children}
    </SectionCard>
  );
}
