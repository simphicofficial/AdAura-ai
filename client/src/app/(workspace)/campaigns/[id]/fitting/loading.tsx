import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function CampaignsIdFittingLoading() {
  return <PageSkeleton label="Loading the fitting preview…" layout="cards" />;
}
