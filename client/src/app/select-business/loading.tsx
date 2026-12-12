import { CardSkeleton, LoadingRegion } from "@/components/app/skeletons";

/** Shown while the business chooser loads. */
export default function SelectBusinessLoading() {
  return (
    <main className="grid min-h-svh place-items-center p-6">
      <LoadingRegion label="Loading your businesses…" className="w-full max-w-md">
        <CardSkeleton lines={5} />
      </LoadingRegion>
    </main>
  );
}
