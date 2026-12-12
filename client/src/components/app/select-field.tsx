"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export const OTHER = "__other__";

export type SelectOption = { value: string; label: string; description?: string };

/**
 * A themed dropdown that still posts like a native field (Radix renders a hidden select).
 * With `otherLabel`, an "Other" choice reveals a text box that takes over the field's name,
 * so the typed value is what the form sends.
 */
export function SelectField({
  id,
  name,
  options,
  defaultValue = "",
  placeholder = "Select…",
  required,
  disabled,
  otherLabel,
  otherPlaceholder,
  otherMaxLength = 80,
  className,
  onValueChange,
  ...aria
}: {
  id: string;
  name: string;
  options: SelectOption[];
  defaultValue?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  /** Offer an "Other" choice with this label and a text box for a custom value. */
  otherLabel?: string;
  otherPlaceholder?: string;
  otherMaxLength?: number;
  className?: string;
  onValueChange?: (value: string) => void;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}) {
  const known = options.some((option) => option.value === defaultValue);
  // A stored value outside the list is shown as the custom value, so an edit never drops it.
  const startsOther = Boolean(defaultValue) && !known && Boolean(otherLabel);
  const [choice, setChoice] = useState(startsOther ? OTHER : defaultValue);
  const [custom, setCustom] = useState(startsOther ? defaultValue : "");
  const isOther = choice === OTHER;
  const extra: SelectOption[] = !known && defaultValue && !otherLabel ? [{ value: defaultValue, label: defaultValue }] : [];

  return (
    <div className={cn("grid gap-2", className)}>
      <Select
        name={isOther ? undefined : name}
        value={choice}
        onValueChange={(value) => {
          setChoice(value);
          onValueChange?.(value === OTHER ? custom : value);
        }}
        required={required && !isOther}
        disabled={disabled}
      >
        <SelectTrigger id={id} aria-describedby={aria["aria-describedby"]} aria-invalid={aria["aria-invalid"]}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {[...extra, ...options].map((option) => (
            <SelectItem key={option.value} value={option.value} description={option.description}>
              {option.label}
            </SelectItem>
          ))}
          {otherLabel && (
            <>
              <SelectSeparator />
              <SelectItem value={OTHER}>{otherLabel}</SelectItem>
            </>
          )}
        </SelectContent>
      </Select>
      {isOther && (
        <Input
          name={name}
          aria-label={`${otherLabel}: type your own`}
          value={custom}
          onChange={(event) => {
            setCustom(event.target.value);
            onValueChange?.(event.target.value);
          }}
          placeholder={otherPlaceholder}
          maxLength={otherMaxLength}
          required={required}
          disabled={disabled}
          autoFocus
          className="animate-in fade-in-0 slide-in-from-top-1"
        />
      )}
    </div>
  );
}
