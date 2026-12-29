"use client";

import { useId, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormMessage } from "./page";

export type AskField = { name: string; label: string; value?: string; type?: "text" | "date" | "time" | "number" | "textarea"; options?: readonly string[]; maxLength?: number; optional?: boolean; min?: string; max?: string };

/** The prototype's `dialog()`: a title, one line of text, a few fields or a plain confirmation, Cancel and one action. */
export function AskDialog({
  title,
  description,
  fields = [],
  submit,
  destructive = false,
  ready = true,
  pending = false,
  pendingText,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  description?: ReactNode;
  fields?: AskField[];
  submit: string;
  destructive?: boolean;
  /** False while what the text says is still being read: the action waits, Cancel does not. */
  ready?: boolean;
  pending?: boolean;
  pendingText?: string;
  error?: ReactNode;
  onSubmit: (values: Record<string, string>) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const id = useId();
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value)])));
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-[460px]" {...(description ? {} : { "aria-describedby": undefined })}>
        {!fields.length && !children && <DialogSign destructive={destructive} />}
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={send} className="grid gap-4">
          {fields.map(({ name, label, value, type = "text", options, optional, ...limits }) => {
            const shared = { id: `${id}-${name}`, name, required: !optional, defaultValue: value, className: "ask-control" };
            return (
              <div key={name} className="grid gap-1.5">
                <label htmlFor={shared.id} className="font-[550]">
                  {label}
                </label>
                {options ? (
                  <select {...shared}>
                    {options.map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </select>
                ) : type === "textarea" ? (
                  <textarea {...shared} rows={4} maxLength={limits.maxLength} />
                ) : (
                  <input {...shared} type={type} {...limits} />
                )}
              </div>
            );
          })}
          {children}
          {error && (
            <FormMessage tone="error" role="alert">
              {error}
            </FormMessage>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" className={destructive ? "bg-rusty-spice" : undefined} disabled={!ready} loading={pending} loadingText={pendingText}>
              {submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The square sign above a plain confirmation: a question, or a warning before something is taken away. */
export function DialogSign({ destructive = false }: { destructive?: boolean }) {
  return (
    <span aria-hidden="true" className="grid size-[47px] place-items-center rounded-[15px] bg-seashell text-[21px] font-semibold text-rusty-spice">
      {destructive ? "!" : "?"}
    </span>
  );
}
