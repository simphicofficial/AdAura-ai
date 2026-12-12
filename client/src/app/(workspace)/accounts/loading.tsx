import { PageSkeleton } from "@/components/app/skeletons";

/** Streams in while this route's data loads; the shell stays interactive. */
export default function AccountsLoading() {
  return <PageSkeleton label="Loading accounts and team…" stats={3} layout="table" />;
}
