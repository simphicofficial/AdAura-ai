import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page";
import { PerformanceScreen } from "@/features/performance/performance-screen";
import { PreviewNotice } from "@/features/preview/preview-notice";

export const metadata: Metadata = { title: "Performance" };

type SearchParams = Promise<{ state?: string }>;

const states = [
  { id: "data", label: "With results" },
  { id: "stale", label: "Meta not answering" },
  { id: "empty", label: "Nothing live yet" },
  { id: "viewer", label: "As a Viewer" },
] as const;

export default async function PerformancePage({ searchParams }: { searchParams: SearchParams }) {
  const { state } = await searchParams;
  const current = states.find((s) => s.id === state)?.id ?? "data";
  return (
    <>
      <PageHeader
        eyebrow="Analytics / Sample data"
        title={<>Campaign <em>performance.</em></>}
        actions={
          <>
            {current !== "empty" && (
              <span className={cn("inline-flex items-center gap-1.5 text-xs font-semibold", current === "stale" ? "text-danger" : "text-muted-foreground")}>
                <RefreshCw className="size-3.5" aria-hidden="true" />
                {current === "stale" ? "Last retrieved 9 Dec, 22:10" : "Updated today, 13:45"}
              </span>
            )}
            <PreviewNotice className="mb-0" current={current} states={states.map((s) => ({ ...s, href: s.id === "data" ? "/performance" : `/performance?state=${s.id}` }))} />
          </>
        }
      />
      <PerformanceScreen key={current} state={current === "viewer" ? "data" : current} canEdit={current !== "viewer"} />
    </>
  );
}
