import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function OrganizationLoading() {
  return <PageSkeleton label="Loading business settings…" layout="split" />;
}
