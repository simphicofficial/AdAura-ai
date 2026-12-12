import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function CampaignsIdProductsLoading() {
  return <PageSkeleton label="Loading product images…" layout="cards" />;
}
