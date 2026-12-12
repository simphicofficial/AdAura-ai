import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function OccasionsLoading() {
  return <PageSkeleton label="Loading the occasion calendar…" layout="cards" />;
}
