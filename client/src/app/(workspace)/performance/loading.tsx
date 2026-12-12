import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function PerformanceLoading() {
  return <PageSkeleton label="Loading results…" stats={6} layout="chart" />;
}
