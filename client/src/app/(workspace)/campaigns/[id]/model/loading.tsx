import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function CampaignsIdModelLoading() {
  return <PageSkeleton label="Loading your models…" layout="cards" />;
}
