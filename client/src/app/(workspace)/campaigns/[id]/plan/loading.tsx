import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function CampaignsIdPlanLoading() {
  return <PageSkeleton label="Loading the campaign plan…" layout="split" />;
}
