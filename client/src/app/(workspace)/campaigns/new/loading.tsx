import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function CampaignsNewLoading() {
  return <PageSkeleton label="Loading the campaign form…" layout="split" />;
}
