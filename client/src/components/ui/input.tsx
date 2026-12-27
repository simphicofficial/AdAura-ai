import * as React from "react"
import { cn } from "cn"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "field-control h-[42px] w-full min-w-0 px-[13px] py-1 text-base file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground md:text-sm [&[type=date]]:tabular-nums [&[type=number]]:tabular-nums",
        className
      )}
      {...props}
    />
  )
}

export { Input }
