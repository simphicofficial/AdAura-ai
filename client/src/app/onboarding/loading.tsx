import { PageSkeleton } from "@/components/app/skeletons";

export default function OnboardingLoading() {
  return (
    <main className="mx-auto w-[min(720px,90%)] pt-[clamp(32px,5vh,72px)]">
      <PageSkeleton label="Loading setup…" layout="form" />
    </main>
  );
}
