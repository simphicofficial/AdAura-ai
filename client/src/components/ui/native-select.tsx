"use client"

import * as React from "react"
import { cn } from "cn"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

/**
 * A drop-in for <select>: same props and <option>-style children, drawn as AdAura's themed dropdown.
 * A visually hidden native select carries the value, `name` and `required` so forms post and
 * validate exactly as before; onChange still receives `event.target.value`.
 */

type NativeSelectProps = Omit<React.ComponentProps<"select">, "size" | "onChange"> & {
  size?: "sm" | "default"
  onChange?: (event: { target: { value: string }; currentTarget: { value: string } }) => void
}

type Option = { value: string; label: React.ReactNode; disabled?: boolean }

const EMPTY = "__empty__"

function collect(children: React.ReactNode, into: Option[] = []): Option[] {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return
    const props = child.props as { value?: unknown; children?: React.ReactNode; disabled?: boolean }
    if (child.type === React.Fragment || child.type === NativeSelectOptGroup || child.type === "optgroup") {
      collect(props.children, into)
      return
    }
    const label = props.children
    into.push({
      value: props.value === undefined ? String(React.Children.toArray(label).join("")) : String(props.value),
      label,
      disabled: props.disabled,
    })
  })
  return into
}

function NativeSelect({
  className,
  size = "default",
  id,
  name,
  value,
  defaultValue,
  onChange,
  required,
  disabled,
  children,
  form,
  ...rest
}: NativeSelectProps) {
  const options = collect(children)
  const controlled = value !== undefined
  // A native select with no default shows its first option; keep that behaviour.
  const [inner, setInner] = React.useState(String(defaultValue ?? options[0]?.value ?? ""))
  const current = controlled ? String(value) : inner
  const placeholder = options.find((option) => option.value === "")?.label

  return (
    <div
      className={cn("group/native-select relative w-full has-[button:disabled]:opacity-60", className)}
      data-slot="native-select-wrapper"
      data-size={size}
    >
      <Select
        value={current === "" ? EMPTY : current}
        disabled={disabled}
        onValueChange={(next) => {
          const real = next === EMPTY ? "" : next
          if (!controlled) setInner(real)
          onChange?.({ target: { value: real }, currentTarget: { value: real } })
        }}
      >
        <SelectTrigger
          id={id}
          size={size}
          data-slot="native-select"
          aria-invalid={rest["aria-invalid"]}
          aria-describedby={rest["aria-describedby"]}
          aria-label={rest["aria-label"]}
          aria-labelledby={rest["aria-labelledby"]}
          className="w-full"
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value || EMPTY} value={option.value || EMPTY} disabled={option.disabled}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {name && (
        <select
          aria-hidden="true"
          tabIndex={-1}
          name={name}
          form={form}
          required={required}
          disabled={disabled}
          value={current}
          onChange={() => undefined}
          className="pointer-events-none absolute bottom-0 left-4 h-px w-px opacity-0"
        >
          {options.map((option) => (
            <option key={option.value || EMPTY} value={option.value}>
              {typeof option.label === "string" ? option.label : option.value}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

function NativeSelectOption(props: React.ComponentProps<"option">) {
  return <option {...props} />
}

function NativeSelectOptGroup(props: React.ComponentProps<"optgroup">) {
  return <optgroup {...props} />
}

export { NativeSelect, NativeSelectOptGroup, NativeSelectOption }
