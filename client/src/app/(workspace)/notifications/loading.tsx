import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function NotificationsLoading() {
  return <PageSkeleton label="Loading notifications…" stats={3} layout="table" />;
}
