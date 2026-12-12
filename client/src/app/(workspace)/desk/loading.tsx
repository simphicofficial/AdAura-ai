import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function DeskLoading() {
  return <PageSkeleton label="Loading your workspace…" stats={4} layout="split" />;
}
