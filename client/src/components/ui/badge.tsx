import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

const badgeVariants = cva(
  "group/badge inline-flex w-fit shrink-0 items-center justify-center gap-[7px] overflow-hidden rounded-full border-0 px-2.5 py-[3px] text-[13px] leading-[19px] font-medium whitespace-nowrap has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-onyx text-white [a]:hover:bg-rusty-spice",
        secondary:
          "bg-violet-soft text-violet-ink [a]:hover:bg-[color-mix(in_srgb,var(--crimson-carrot)_14%,var(--white))]",
        destructive:
          "bg-destructive/10 text-destructive focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:focus-visible:ring-destructive/40 [a]:hover:bg-destructive/20",
        outline:
          "bg-card text-ink-2 shadow-[inset_0_0_0_1px_var(--border)] [a]:hover:bg-surface-sunken",
        ghost:
          "hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
        success: "bg-success-soft text-success",
        /** Running now. */
        live: "bg-bright-snow text-foreground",
        warning: "bg-warning-soft text-warning",
        danger: "bg-danger-soft text-danger",
        info: "bg-info-soft text-info",
        muted: "bg-surface-muted text-ink-2",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

const dotColors = {
  onyx: "bg-onyx",
  crimson: "bg-crimson-carrot",
  rusty: "bg-rusty-spice",
  grey: "bg-muted-foreground",
} as const

function Badge({
  className,
  variant = "default",
  asChild = false,
  dot,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    asChild?: boolean
    /** A status dot before the label; the label still says the status. */
    dot?: keyof typeof dotColors
  }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    >
      {asChild ? children : (
        <>
          {dot && <span aria-hidden="true" className={cn("size-[7px] shrink-0 rounded-full", dotColors[dot])} />}
          {children}
        </>
      )}
    </Comp>
  )
}

export { Badge, badgeVariants }
