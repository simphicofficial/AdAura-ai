import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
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
        eyebrow="Facebook Feed · PKR"
        title="Performance"
        description="What your live ads did, with the formulas behind every rate, and the changes AdAura suggests for you to approve."
        actions={
          current !== "empty" && (
            <div className="grid gap-1 text-right">
              <label htmlFor="range" className="sr-only">
                Date range
              </label>
              <NativeSelect id="range" defaultValue="7" className="w-52">
                <NativeSelectOption value="7">Last 7 days · 4–10 Dec</NativeSelectOption>
                <NativeSelectOption value="14">Last 14 days</NativeSelectOption>
                <NativeSelectOption value="30">Last 30 days</NativeSelectOption>
              </NativeSelect>
              <span className="text-xs text-muted-foreground">{current === "stale" ? "Last retrieved 9 Dec, 22:10" : "Last retrieved today, 13:45"}</span>
            </div>
          )
        }
      />
      <PreviewNotice current={current} states={states.map((s) => ({ ...s, href: s.id === "data" ? "/performance" : `/performance?state=${s.id}` }))} />
      <PerformanceScreen key={current} state={current === "viewer" ? "data" : current} canEdit={current !== "viewer"} />
    </>
  );
}
