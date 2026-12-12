import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function CampaignsIdStudioLoading() {
  return <PageSkeleton label="Loading visual direction…" layout="cards" />;
}
