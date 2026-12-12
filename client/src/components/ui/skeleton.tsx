import { cn } from "cn"

/** A placeholder block with a sweeping highlight. Pair a group of them with one role="status" label. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn(
        "relative overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--muted),var(--foreground)_7%)]",
        "after:absolute after:inset-0 after:-translate-x-full after:animate-[shimmer_1.6s_infinite] after:bg-linear-to-r after:from-transparent after:via-white/60 after:to-transparent",
        className
      )}
      {...props}
    />
  )
}

export { Skeleton }
