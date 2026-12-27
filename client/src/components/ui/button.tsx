import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"
import { Spinner } from "@/components/ui/spinner"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border-0 bg-clip-padding text-[13.5px] leading-none font-bold whitespace-nowrap transition-[background,box-shadow,filter] select-none active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-primary hover:bg-rusty-spice",
        /** Quiet violet action (design system "soft"). */
        soft: "bg-violet-soft text-violet-ink hover:bg-[color-mix(in_srgb,var(--crimson-carrot)_14%,var(--white))]",
        outline:
          "bg-card text-foreground shadow-[inset_0_0_0_1px_var(--border),0_1px_2px_rgb(22_22_26/0.05)] hover:bg-surface-sunken hover:shadow-[inset_0_0_0_1px_var(--input),0_1px_2px_rgb(22_22_26/0.05)] aria-expanded:bg-surface-sunken",
        secondary:
          "bg-violet-soft text-violet-ink hover:bg-[color-mix(in_srgb,var(--crimson-carrot)_14%,var(--white))] aria-expanded:bg-[color-mix(in_srgb,var(--crimson-carrot)_14%,var(--white))]",
        ghost:
          "text-ink-2 hover:bg-surface-muted hover:text-foreground aria-expanded:bg-surface-muted aria-expanded:text-foreground",
        destructive:
          "bg-destructive text-white hover:brightness-108",
        link: "text-primary underline-offset-4 hover:underline",
        /** The primary action on a dark decision panel. */
        inverse: "bg-sun text-foreground font-extrabold hover:brightness-104",
        /** A soft sun-yellow highlight action. */
        sun: "bg-sun text-foreground font-extrabold hover:brightness-104",
        /** Quiet action on a dark panel. */
        "panel-outline": "bg-white/[0.06] text-panel-foreground shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)] hover:bg-white/[0.12]",
      },
      size: {
        default:
          "h-10 gap-2 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-md px-3 text-[12.5px] in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-[46px] gap-2 px-5 text-[14.5px] has-data-[icon=inline-end]:pr-3.5 has-data-[icon=inline-start]:pl-3.5",
        icon: "size-[38px]",
        "icon-xs":
          "size-7 rounded-sm [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm":
          "size-8 rounded-md",
        "icon-lg": "size-[46px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

/**
 * `loading` swaps the leading icon for a spinner, disables the button and marks it busy;
 * `loadingText` (optional) replaces the label while it runs so screen readers hear the change.
 */
function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  loading = false,
  loadingText,
  children,
  disabled,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    loading?: boolean
    loadingText?: React.ReactNode
  }) {
  const Comp = asChild ? Slot.Root : "button"
  const classes = cn(buttonVariants({ variant, size, className }))

  if (asChild) {
    return (
      <Comp data-slot="button" data-variant={variant} data-size={size} className={classes} {...props}>
        {children}
      </Comp>
    )
  }

  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(classes, loading && "disabled:opacity-80 [&>svg:not([data-slot=spinner])]:first-of-type:hidden")}
      {...props}
    >
      {loading && <Spinner />}
      {loading && loadingText ? loadingText : children}
    </button>
  )
}

export { Button, buttonVariants }
