import type { Metadata } from "next";
import { TwinLogo } from "@/components/brand/twin-logo";
import { Suspense } from "react";
import { PageTitle } from "@/components/app/page";
import { ApiStatus, ApiStatusCard } from "@/features/system-status/api-status";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Workspace status" };

export default function StatusPage() {
  return (
    <>
      <header className="border-b bg-card py-5">
        <div className="mx-auto w-[min(100%-2.5rem,64rem)]">
          <TwinLogo href="/" />
        </div>
      </header>
      <main className="mx-auto grid w-[min(100%-2.5rem,64rem)] gap-6 py-10 md:py-16">
        <PageTitle>Workspace <em>status</em></PageTitle>
        <Suspense fallback={<ApiStatusCard state="checking" />}>
          <ApiStatus />
        </Suspense>
      </main>
    </>
  );
}
