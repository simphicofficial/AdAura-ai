import { Skeleton } from "@/components/ui/skeleton";

/** Shown while the desk waits for /v1/me and /v1/members. */
export default function DeskLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">
        <h2>Loading your workspace…</h2>
        <p>Checking your business and role.</p>
      </span>
      <div className="space-y-2">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-8 w-64" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Skeleton className="h-80 rounded-xl" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
    </div>
  );
}
