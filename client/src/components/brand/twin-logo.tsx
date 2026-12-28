import Link from "next/link";
import { TwinMorph } from "@/components/brand/twin-a";
import { cn } from "@/lib/utils";

/**
 * The AdAura home link: the Twin A mark at rest, morphing into the wordmark on hover or keyboard focus.
 * Sizes are the prototype's (globals.css): 124 px, 136 px for `.logo` on the landing page, smaller on phones.
 * The box always has the wordmark's width and the mark sits at its left edge, so the controls beside it
 * never move. The accessible name stays "AdAura". The morph is instant under prefers-reduced-motion.
 */
export function TwinLogo({ href, className }: { href: string; className?: string }) {
  return (
    <Link href={href} aria-label="AdAura" className={cn("twin-link inline-flex min-h-10 shrink-0 items-center rounded-md", className)}>
      <TwinMorph />
    </Link>
  );
}
