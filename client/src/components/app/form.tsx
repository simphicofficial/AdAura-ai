import type { ComponentProps, ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/**
 * One labelled control with an optional hint and error. Native inputs stay native (forms post
 * to server actions without JavaScript); shadcn's Input, Textarea and NativeSelect style them.
 */
export function FormField({
  label,
  htmlFor,
  hint,
  hintId,
  error,
  errorId,
  optional,
  required,
  className,
  children,
}: {
  label: ReactNode;
  htmlFor: string;
  hint?: ReactNode;
  hintId?: string;
  error?: ReactNode;
  errorId?: string;
  optional?: boolean;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("grid gap-1.5", className)} data-invalid={error ? true : undefined}>
      <Label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
        {optional && <span className="font-normal text-muted-foreground"> (optional)</span>}
        {required && <span className="font-normal text-muted-foreground"> (required)</span>}
      </Label>
      {children}
      {hint && (
        <p className="text-xs text-muted-foreground" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="text-sm font-medium text-danger" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Two or more fields side by side on wider screens. */
export function FieldRow({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("grid gap-4 sm:grid-cols-2", className)} {...props} />;
}

/** A radio group whose options are bordered tiles. Values post like any native radio. */
export function ChoiceGroup({
  legend,
  name,
  options,
  defaultValue,
  required,
  disabled,
  hint,
  error,
  className,
}: {
  legend: ReactNode;
  name: string;
  options: { value: string; label: ReactNode; description?: ReactNode }[];
  defaultValue?: string;
  required?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
}) {
  return (
    <fieldset className={cn("grid gap-2 disabled:opacity-60", className)} disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card p-3 text-sm shadow-xs transition-colors hover:bg-muted/60 has-checked:border-primary has-checked:bg-accent/60 has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/40"
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              required={required}
              defaultChecked={defaultValue === option.value}
              className="mt-0.5 size-4 accent-(--primary) focus-visible:outline-none"
            />
            <span className="grid gap-0.5">
              <span className="font-medium">{option.label}</span>
              {option.description && <span className="text-xs text-muted-foreground">{option.description}</span>}
            </span>
          </label>
        ))}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p className="text-sm font-medium text-danger">{error}</p>}
    </fieldset>
  );
}
