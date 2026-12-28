"use client";

import { Camera, Image as ImageIcon, Tag, type LucideIcon } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { SelectOption } from "@/components/app/select-field";

const OTHER = "__other__";
const cardIcons: Record<string, LucideIcon> = { lifestyle: ImageIcon, studio: Camera, promotional: Tag };

const choice =
  "relative flex cursor-pointer border border-border bg-card transition-colors hover:border-accent-line hover:bg-accent-tint has-checked:border-crimson-carrot has-checked:bg-seashell has-checked:text-rusty-spice has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-crimson-carrot";

/**
 * One answer from a short list, as onboarding's chips or cards. Real radios under the hood, so the
 * form posts them and the browser enforces `required`. "Other" swaps in a text box that takes the name.
 */
export function ChoiceField({
  id,
  name,
  label,
  options,
  defaultValue,
  required,
  requireInBrowser,
  error,
  cards,
  otherLabel,
  otherPlaceholder,
  images,
}: {
  id: string;
  name: string;
  label: string;
  options: SelectOption[];
  defaultValue: string;
  required: boolean;
  requireInBrowser: boolean;
  error?: string;
  /** Larger cards with an icon and a description, for the choices that need explaining. */
  cards?: boolean;
  otherLabel?: string;
  otherPlaceholder?: string;
  /** A photo for each value, shown in place of the icon on the larger cards. */
  images?: Record<string, { src: string; position: string; zoom?: boolean }>;
}) {
  const known = options.some((option) => option.value === defaultValue);
  const [picked, setPicked] = useState(defaultValue && !known && otherLabel ? OTHER : defaultValue);
  const [custom, setCustom] = useState(known ? "" : defaultValue);
  const all = otherLabel ? [...options, { value: OTHER, label: otherLabel }] : options;

  return (
    <fieldset className="col-span-full min-w-0" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="mb-3 text-[0.9375rem] font-semibold">
        {label}
        {required && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(required)</span>}
      </legend>
      <div className={cn(cards ? "grid gap-3 sm:grid-cols-3" : "flex flex-wrap gap-2")}>
        {all.map((option, index) => {
          const Icon = cardIcons[option.value];
          const image = images?.[option.value];
          return (
            <label
              key={option.value}
              className={cn(choice, cards ? "flex-col items-start gap-3 rounded-[20px] p-4 shadow-card" : "items-center rounded-full px-4 py-2.5 text-sm")}
            >
              <input
                type="radio"
                // Under "Other" the text box carries the name.
                name={picked === OTHER ? `${name}-choice` : name}
                value={option.value}
                checked={picked === option.value}
                onChange={() => setPicked(option.value)}
                required={requireInBrowser && index === 0}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
              {image && (
                <span className="relative block aspect-square w-full overflow-hidden rounded-xl" aria-hidden="true">
                  <Image src={image.src} alt="" fill sizes="220px" className={cn("object-cover", image.zoom && "scale-[1.8]")} style={{ objectPosition: image.position, transformOrigin: image.position }} />
                </span>
              )}
              {cards && Icon && !image && <Icon className="size-9 rounded-[10px] bg-bright-snow p-2 text-muted-foreground" aria-hidden="true" />}
              <span className={cn(cards && "font-semibold")}>{option.label}</span>
              {cards && option.description && <span className="text-xs text-muted-foreground">{option.description}</span>}
            </label>
          );
        })}
      </div>
      {picked === OTHER && (
        <Input
          name={name}
          aria-label={`${otherLabel}: type your own`}
          value={custom}
          onChange={(event) => setCustom(event.target.value)}
          placeholder={otherPlaceholder}
          maxLength={80}
          required={requireInBrowser}
          autoFocus
          className="mt-3"
        />
      )}
      {error && (
        <p id={`${id}-error`} className="mt-2 text-sm font-medium text-danger">
          {label}: {error}
        </p>
      )}
    </fieldset>
  );
}
