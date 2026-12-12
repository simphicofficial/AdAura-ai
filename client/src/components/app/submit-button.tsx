"use client";

import type { ComponentProps, ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";

/**
 * A submit button that shows a spinner while its form's server action runs.
 * When a form has several submit buttons, only the one that was pressed spins.
 */
export function SubmitButton({
  pendingText,
  name,
  value,
  ...props
}: Omit<ComponentProps<typeof Button>, "type" | "loading" | "loadingText"> & { pendingText?: ReactNode }) {
  const { pending, data } = useFormStatus();
  const mine = pending && (!name || data?.get(String(name)) === String(value ?? ""));
  return <Button {...props} type="submit" name={name} value={value} loading={mine} loadingText={pendingText} disabled={pending || props.disabled} />;
}
