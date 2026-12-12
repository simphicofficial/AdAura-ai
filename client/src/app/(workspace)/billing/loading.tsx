import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function BillingLoading() {
  return <PageSkeleton label="Loading billing…" stats={4} layout="split" />;
}
