import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { SearchIcon } from "@/components/icons";

/** Shown for an unknown campaign or one that belongs to another business. */
export function NotFound() {
  return (
    <Empty className="border bg-card" aria-labelledby="not-found-title">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchIcon />
        </EmptyMedia>
        <EmptyTitle>
          <h1 id="not-found-title" className="text-lg font-semibold">
            Campaign not found
          </h1>
        </EmptyTitle>
        <EmptyDescription>It may belong to another business, or the link may be out of date.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <Link href="/campaigns">Back to campaigns</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
