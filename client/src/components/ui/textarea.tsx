import * as React from "react"
import { cn } from "cn"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "field-control flex field-sizing-content min-h-[92px] w-full px-[13px] py-3 text-base leading-normal md:text-sm",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
