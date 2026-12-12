import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function BrandLoading() {
  return <PageSkeleton label="Loading your brand profile…" layout="form" />;
}
