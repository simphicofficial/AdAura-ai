import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function CampaignsIdReviewLoading() {
  return <PageSkeleton label="Loading content review…" layout="split" />;
}
