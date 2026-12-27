import type { ComponentProps, ReactNode } from "react";
import { Check, CircleAlert } from "lucide-react";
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
    <div className={cn("grid content-start gap-1.5", className)} data-invalid={error ? true : undefined}>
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
        <p className="flex items-center gap-1.5 text-sm font-medium text-danger" id={errorId}>
          <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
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
            className="group/choice relative flex cursor-pointer items-start gap-3 rounded-[14px] bg-card p-3.5 text-sm shadow-[0_0_0_1px_var(--border)] transition-[background-color,box-shadow] hover:bg-accent-tint hover:shadow-[0_0_0_1px_var(--input)] has-checked:bg-seashell has-checked:shadow-[0_0_0_1.75px_var(--crimson-carrot)] has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-foreground"
          >
            {/* Invisible but covering the card, so it stays a real, clickable radio. */}
            <input
              type="radio"
              name={name}
              value={option.value}
              required={required}
              defaultChecked={defaultValue === option.value}
              className="absolute inset-0 cursor-pointer appearance-none rounded-[14px] opacity-0"
            />
            <span className="grid flex-1 gap-0.5">
              <span className="font-semibold">{option.label}</span>
              {option.description && <span className="text-muted-foreground">{option.description}</span>}
            </span>
            <span
              aria-hidden="true"
              className="grid size-[18px] shrink-0 place-items-center rounded-full text-white shadow-[inset_0_0_0_1.5px_var(--control-border)] group-has-checked/choice:bg-crimson-carrot group-has-checked/choice:shadow-none"
            >
              <Check className="size-3 opacity-0 group-has-checked/choice:opacity-100" strokeWidth={3.5} />
            </span>
          </label>
        ))}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p className="text-sm font-medium text-danger">{error}</p>}
    </fieldset>
  );
}
