import type { Metadata } from "next";
import Image from "next/image";
import { Suspense } from "react";
import { ApiStatus, ApiStatusCard } from "@/features/system-status/api-status";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Workspace status" };

export default function StatusPage() {
  return (
    <>
      <header className="brand-bar">
        <div className="content-width">
          <Image src="/brand/adaura.svg" alt="AdAura" width={112} height={34} />
        </div>
      </header>
      <main className="content-width workspace">
        <h1>Workspace status</h1>
        <Suspense fallback={<ApiStatusCard state="checking" />}>
          <ApiStatus />
        </Suspense>
      </main>
    </>
  );
}
