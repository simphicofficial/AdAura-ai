import type { ReactNode } from "react";
import { StatePanel } from "@/components/app/state-panel";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Loading placeholders shaped like the content they stand in for. Each group announces itself once
 * through role="status"; the blocks themselves are hidden from screen readers.
 */

export function LoadingRegion({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={cn("grid gap-6", className)}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function HeaderSkeleton({ actions = 1 }: { actions?: number }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <Skeleton className="h-9 w-72 max-w-full" />
      <div className="flex gap-2">
        {Array.from({ length: actions }, (_, i) => (
          <Skeleton key={i} className="h-11 w-36 rounded-xl" />
        ))}
      </div>
    </div>
  );
}

/** A horizontal tab bar while its panels load. */
export function TabsSkeleton({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("flex h-12 w-fit max-w-full gap-1 overflow-hidden rounded-xl border border-border bg-muted p-1", className)}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className={cn("h-full w-28 rounded-lg", i === 0 ? "bg-card" : "bg-foreground/5")} />
      ))}
    </div>
  );
}

export function StatSkeletons({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,14rem),1fr))]">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="grid gap-3 rounded-2xl border border-border bg-card p-5 shadow-card">
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-8 rounded-lg" />
            <Skeleton className="h-3.5 w-24" />
          </div>
          <Skeleton className="h-8 w-28" />
          <Skeleton className="h-3 w-36" />
        </div>
      ))}
    </div>
  );
}

export function CardSkeleton({ lines = 4, className, media = false }: { lines?: number; className?: string; media?: boolean }) {
  return (
    <div className={cn("grid content-start gap-4 rounded-2xl border border-border bg-card p-5.5 shadow-card", className)}>
      <div className="flex items-center gap-3">
        <Skeleton className="size-9 rounded-xl" />
        <div className="grid flex-1 gap-2">
          <Skeleton className="h-4 w-40 max-w-full" />
          <Skeleton className="h-3 w-56 max-w-full" />
        </div>
      </div>
      {media && <Skeleton className="h-44 w-full rounded-2xl" />}
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn("h-3.5", i % 3 === 2 ? "w-2/3" : "w-full")} />
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 5, columns = 4, className }: { rows?: number; columns?: number; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-2xl border border-border bg-card shadow-card", className)}>
      <div className="flex items-center justify-between gap-4 p-5.5">
        <div className="grid gap-2">
          <Skeleton className="h-4 w-44" />
          <Skeleton className="h-3 w-60 max-w-full" />
        </div>
        <Skeleton className="h-10 w-56 max-w-[40%] rounded-xl" />
      </div>
      <div className="flex gap-4 border-y border-border bg-muted/80 px-5 py-3.5">
        {Array.from({ length: columns }, (_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-4 border-b border-border/80 px-5 py-4 last:border-b-0">
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton key={c} className={cn("flex-1", c === 0 ? "h-9" : "h-4")} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function ChartSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("grid gap-4 rounded-2xl border border-border bg-card p-5.5 shadow-card", className)}>
      <div className="flex justify-between gap-4">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-9 w-48 rounded-xl" />
      </div>
      <div className="flex h-64 items-end gap-2">
        {[40, 62, 48, 75, 58, 82, 66, 90, 72, 60, 85, 70].map((h, i) => (
          <Skeleton key={i} className="flex-1 rounded-t-lg rounded-b-none" style={{ height: `${h}%` }} />
        ))}
      </div>
    </div>
  );
}

/**
 * Explains a wait that is longer than usual: the live API sleeps after a quiet time (D79). It comes in after
 * 6 seconds by CSS alone, because a page opened in full runs none of its code until it is complete.
 */
function LongWait() {
  return (
    <div className="absolute inset-x-0 top-12 z-10 grid justify-items-center px-4 animate-[appear_0.4s_ease-out_6s_both]">
      <StatePanel
        kind="loading"
        title={<>Getting AdAura <em>ready.</em></>}
        description="This can take up to a minute when nobody has used AdAura for a while. Your page opens by itself."
        className="rounded-[20px] border border-border bg-card shadow-elevation"
      />
    </div>
  );
}

/** The generic page placeholder used by route-level loading.tsx files. */
export function PageSkeleton({
  label,
  stats = 0,
  layout = "cards",
}: {
  label: string;
  stats?: number;
  layout?: "cards" | "table" | "split" | "chart" | "form";
}) {
  return (
    <LoadingRegion label={label} className="relative">
      <LongWait />
      <HeaderSkeleton />
      {stats > 0 && <StatSkeletons count={stats} />}
      {layout === "table" && <TableSkeleton rows={6} />}
      {layout === "chart" && (
        <>
          <ChartSkeleton />
          <div className="grid gap-6 lg:grid-cols-2">
            <CardSkeleton lines={5} />
            <TableSkeleton rows={4} columns={3} />
          </div>
        </>
      )}
      {layout === "split" && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <TableSkeleton rows={5} />
          <CardSkeleton lines={6} />
        </div>
      )}
      {layout === "form" && (
        <div className="grid gap-6 xl:grid-cols-[21rem_minmax(0,1fr)]">
          <CardSkeleton lines={6} media />
          <div className="grid content-start gap-5">
            <TabsSkeleton count={5} />
            <CardSkeleton lines={8} />
          </div>
        </div>
      )}
      {layout === "cards" && (
        <div className="grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(min(100%,20rem),1fr))]">
          <CardSkeleton lines={4} media />
          <CardSkeleton lines={5} />
          <CardSkeleton lines={3} />
        </div>
      )}
    </LoadingRegion>
  );
}
