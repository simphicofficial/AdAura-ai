import { PEAKS } from "@/components/brand/twin-a";
import { cn } from "@/lib/utils";

/** The branded loader: the two peaks draw themselves over a faint guide, then a light sweeps along them inside widening rings. Static under reduced motion. */
export function TwinLoader({ label, className }: { /** Omit when the text beside the loader already says what is loading. */ label?: string; className?: string }) {
  return (
    <div role={label ? "status" : undefined} className={cn("flex flex-col items-center gap-6 text-sm font-medium", className)}>
      <span className="twin-loader grid h-[108px] w-[108px] place-items-center">
        <svg viewBox="-50 -40 100 80" aria-hidden="true" className="w-[90px]" fill="none" stroke="currentColor" strokeWidth={9} strokeLinecap="round" strokeLinejoin="round">
          {PEAKS.map((d, i) => (
            <path key={d} d={d} opacity={0.12} className={cn(i === 1 && "stroke-crimson-carrot")} />
          ))}
          {PEAKS.map((d, i) => (
            <path key={d} d={d} pathLength={100} className={cn("twin-draw", i === 1 && "stroke-crimson-carrot")} />
          ))}
          {PEAKS.map((d) => (
            <path key={d} d={d} pathLength={100} className="twin-shine stroke-seashell" />
          ))}
        </svg>
      </span>
      {label}
    </div>
  );
}
