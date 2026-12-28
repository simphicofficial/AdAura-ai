import type { CSSProperties } from "react";
import { LETTERS, MONOGRAM } from "@/components/brand/twin-paths";
import { cn } from "@/lib/utils";

/** The two interlocking peaks, in a 100 × 80 box centred on zero. */
export const PEAKS = ["M-37 28L-10 -28L17 28", "M-17 28L10 -28L37 28"] as const;

/** Strokes that belong to the second (crimson) peak: the second "A", "u" and the last "a". */
const SECOND_PEAK = new Set([4, 5, 6, 8, 9]);

const stroke = { fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** The Twin A monogram at rest. */
export function TwinA({ className }: { className?: string }) {
  return (
    <svg viewBox="-50 -40 100 80" aria-hidden="true" className={cn("block", className)} {...stroke} strokeWidth={9}>
      <path d={PEAKS[0]} />
      <path d={PEAKS[1]} className="stroke-crimson-carrot" />
    </svg>
  );
}

/**
 * Monogram that morphs into the AdAura wordmark when the `.twin-link` around it is hovered or focused.
 * The mark has one crimson peak; the wordmark is one colour, the text colour (colours in globals.css).
 */
export function TwinMorph({ className }: { className?: string }) {
  return (
    <svg viewBox="-5 -10 366 90" aria-hidden="true" className={cn("twin-morph block", className)} {...stroke}>
      {LETTERS.map((letter, i) => {
        const side = SECOND_PEAK.has(i) ? 1 : 0;
        return (
          <path
            key={letter}
            d={letter}
            data-peak={side + 1}
            style={{ "--monogram": `path("${MONOGRAM[side]}")`, "--letter": `path("${letter}")` } as CSSProperties}
          />
        );
      })}
    </svg>
  );
}
