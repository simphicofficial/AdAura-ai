import { Suspense } from "react";
import { ApiStatus, ApiStatusCard } from "@/features/system-status/api-status";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <main className="content-width workspace">
      <h1>Workspace status</h1>
      <Suspense fallback={<ApiStatusCard state="checking" />}>
        <ApiStatus />
      </Suspense>
    </main>
  );
}
