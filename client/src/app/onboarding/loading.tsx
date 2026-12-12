import { PageSkeleton } from "@/components/app/skeletons";

export default function OnboardingLoading() {
  return (
    <main className="mx-auto w-full max-w-5xl p-6">
      <PageSkeleton label="Loading setup…" layout="form" />
    </main>
  );
}
