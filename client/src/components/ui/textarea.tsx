import * as React from "react"
import { cn } from "cn"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-20 w-full rounded-lg border-0 bg-card px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--control-border)] hover:shadow-[inset_0_0_0_1px_var(--ink-2)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--crimson-carrot),0_0_0_4px_rgb(242_80_15/0.14)] leading-relaxed text-base transition-colors outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
