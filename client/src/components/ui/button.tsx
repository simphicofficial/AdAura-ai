import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"
import { Spinner } from "@/components/ui/spinner"

// Prototype `.b` buttons: 550 weight, a small press, and a trailing arrow that nudges on hover.
const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border-0 text-sm leading-none font-[550] tracking-[-0.005em] whitespace-nowrap transition-[background-color,box-shadow,transform] select-none active:not-aria-[haspopup]:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 aria-invalid:ring-3 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[17px] [&_svg]:[stroke-width:2] [&_[data-icon=inline-end]]:transition-transform hover:[&_[data-icon=inline-end]]:translate-x-[3px]",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-primary hover:bg-rusty-spice",
        /** Quiet action on a seashell fill. */
        soft: "bg-seashell text-rusty-spice hover:bg-[color-mix(in_srgb,var(--crimson-carrot)_14%,var(--white))]",
        /** The secondary action: white with a hairline. `secondary` is the same look. */
        outline: "bg-card text-foreground shadow-[0_0_0_1px_var(--input),0_1px_2px_rgb(22_22_26/0.05)] hover:bg-accent-tint aria-expanded:bg-accent-tint",
        secondary: "bg-card text-foreground shadow-[0_0_0_1px_var(--input),0_1px_2px_rgb(22_22_26/0.05)] hover:bg-accent-tint aria-expanded:bg-accent-tint",
        ghost: "bg-transparent text-foreground hover:bg-accent-tint aria-expanded:bg-accent-tint",
        destructive: "bg-card text-destructive shadow-[0_0_0_1px_rgb(184_61_18/0.3)] hover:bg-seashell",
        link: "text-rusty-spice underline-offset-[3px] hover:underline",
        /** The primary action on a dark decision panel. */
        inverse: "bg-sun text-foreground hover:brightness-105",
        /** A highlight action in crimson. */
        sun: "bg-sun text-foreground hover:brightness-105",
        /** Quiet action on a dark panel. */
        "panel-outline": "bg-white/[0.06] text-panel-foreground shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)] hover:bg-white/[0.12]",
      },
      size: {
        default: "h-10 gap-2 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        xs: "h-6 gap-1 rounded-xs px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-sm px-3 text-[13px] [&_svg:not([class*='size-'])]:size-[15px]",
        lg: "h-[46px] gap-2 rounded-lg px-5 text-[15px]",
        icon: "size-10",
        "icon-xs": "size-7 rounded-xs [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8 rounded-sm",
        "icon-lg": "size-[46px] rounded-lg",
      },
    },
    /* A link button is just text: no box around it. */
    compoundVariants: [{ variant: "link", size: ["default", "sm", "lg"], class: "h-auto px-0" }],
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
