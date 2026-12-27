import Image from "next/image";
import Link from "next/link";
import { ArrowIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { nextStep } from "@/features/campaigns/stages";
import { categories, type Category } from "./categories";

type Campaign = { id: string; name: string; product_name: string; stage: string };

/** The one thing to do next: start the first campaign, or pick up the one that is waiting. */
export function OverviewHero({ current, category, canCreate }: { current: Campaign | null; category: Category; canCreate: boolean }) {
  const art = categories[category];
  const step = current && nextStep(current);
  return (
    <section
      aria-labelledby="hero-title"
      className="grid overflow-hidden rounded-[22px] border border-border bg-[linear-gradient(110deg,white,var(--seashell)_54%)] shadow-card @3xl:grid-cols-[54%_46%]"
    >
      <div className="self-center p-6 md:p-10">
        <h2 id="hero-title" className="text-[clamp(2rem,3.5cqw,3.25rem)] leading-[1.05] font-semibold tracking-tight break-words">
          {current ? (
            current.name
          ) : (
            <>
              Create your <em className="display-accent block">first campaign.</em>
            </>
          )}
        </h2>
        <p className="mt-4 mb-6 max-w-sm text-[0.9375rem] leading-relaxed text-muted-foreground">
          {current
            ? `${current.product_name} · next: ${step!.label.toLowerCase()}`
            : "Turn a product photo into a styled visual, write your ad and plan your launch."}
        </p>
        <div className="flex flex-wrap items-center gap-4">
          {step?.href && (
            <Button asChild size="lg" className="rounded-full">
              <Link href={step.href}>
                {canCreate ? "Resume campaign" : "View campaign"}
                <ArrowIcon />
              </Link>
            </Button>
          )}
          {canCreate &&
            (current ? (
              <Link href="/campaigns/new" className="text-sm font-semibold hover:text-rusty-spice">
                New campaign
              </Link>
            ) : (
              <Button asChild size="lg" className="rounded-full">
                <Link href="/campaigns/new">
                  Create campaign
                  <ArrowIcon />
                </Link>
              </Button>
            ))}
        </div>
      </div>
      <div className="relative order-first h-48 @3xl:order-none @3xl:h-auto @3xl:min-h-80">
        <Image src={`/landing/${art.image}.webp`} alt="" fill sizes="(min-width: 1024px) 40vw, 100vw" className="object-cover" style={{ objectPosition: art.position }} priority />
        <span className="absolute right-5 bottom-4 rounded-full bg-white/90 px-3 py-1.5 text-xs font-medium">Example · {category}</span>
      </div>
    </section>
  );
}
