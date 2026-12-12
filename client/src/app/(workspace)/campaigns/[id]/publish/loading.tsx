import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function CampaignsIdPublishLoading() {
  return <PageSkeleton label="Loading publishing…" layout="split" />;
}
