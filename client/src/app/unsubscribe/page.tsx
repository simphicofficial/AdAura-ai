import type { Metadata } from "next";
import Image from "next/image";
import { UnsubscribeForm } from "@/features/notifications/unsubscribe-form";

// The address holds the token, so it is not passed on to other sites or indexed.
export const metadata: Metadata = { title: "Stop occasion emails", referrer: "no-referrer", robots: { index: false } };
export const maxDuration = 120;

/** Where "Stop these emails" in an email leads (D56). Works without signing in. */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return (
    <div className="grid min-h-svh grid-rows-[auto_1fr] bg-background">
      <header className="bg-panel py-4">
        <div className="mx-auto w-[min(100%-2.5rem,30rem)]">
          <Image src="/brand/adaura.svg" alt="AdAura" width={104} height={32} />
        </div>
      </header>
      <main className="mx-auto w-[min(100%-2.5rem,30rem)] py-12 md:py-20">
        <UnsubscribeForm token={typeof token === "string" ? token : ""} />
      </main>
    </div>
  );
}
