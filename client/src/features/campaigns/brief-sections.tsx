"use client";

import { Megaphone, MessageCircle, MousePointerClick, ShoppingCart } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { ChoiceGroup, FieldRow, FormField } from "@/components/app/form";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { categories, type Category } from "@/features/overview/categories";
import { currencies, MAX_BUDGET } from "@/features/planning/hints";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { formatDay } from "@/features/shared/format";
import { goals, occasionRef, photoStyles, type Brief, type BriefField } from "./brief";

export const briefCard = "min-w-0 rounded-[20px] border border-border bg-card p-4 shadow-elevation sm:p-6";

const goalIcons = { sales: ShoppingCart, traffic: MousePointerClick, engagement: MessageCircle, awareness: Megaphone } as const;

export type BriefProps = {
  brief: Brief;
  set: (field: BriefField, value: string) => void;
  errors?: Record<string, string>;
  disabled?: boolean;
};

export function BriefSection({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  const id = `brief-${number}`;
  return (
    <section aria-labelledby={id} className={briefCard}>
      <h2 id={id} className="mb-5 scroll-mt-6 flex items-center gap-3 text-xl font-semibold tracking-tight">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-seashell text-[13px] text-rusty-spice">
          0{number}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** What the campaign itself stores: name, product, objective and how the product is shown. `locked` fields cannot change now. */
export function CampaignSections({ brief, set, errors = {}, locked = [], sources = {}, category }: Omit<BriefProps, "disabled"> & { locked?: readonly string[]; sources?: Record<string, string>; category: Category }) {
  const described = (name: BriefField) => (errors[name] ? { "aria-invalid": true, "aria-describedby": `${name}-error` } : {});
  const text = (name: BriefField) => ({ id: name, name, value: brief[name], disabled: locked.includes(name), onChange: (e: { target: { value: string } }) => set(name, e.target.value), ...described(name) });
  const source = (name: string) => (sources[name] === "history" ? "From your last campaign" : sources[name] === "brand" ? "From your brand profile" : undefined);
  const art = categories[category];

  return (
    <>
      <BriefSection number={1} title="Campaign details">
        <div className="grid gap-5">
          <FieldRow>
            <FormField label="Campaign name" htmlFor="name" error={errors.name} errorId="name-error">
              <Input {...text("name")} required maxLength={120} placeholder="Weekend essentials" />
            </FormField>
            <FormField label="Product or collection" htmlFor="product_name" hint={source("product_name")} error={errors.product_name} errorId="product_name-error">
              <Input {...text("product_name")} required maxLength={120} placeholder="Leather sneakers" />
            </FormField>
          </FieldRow>
          <FormField label="Product description" htmlFor="product_description" optional hint={source("product_description")}>
            <Textarea {...text("product_description")} rows={3} maxLength={2000} placeholder="Materials, colours and what makes it special" />
          </FormField>
        </div>
      </BriefSection>

      <BriefSection number={2} title="Objective">
        <ChoiceGroup
          legend="Campaign objective"
          legendHidden
          name="objective"
          required
          disabled={locked.includes("objective")}
          value={brief.objective}
          onValueChange={(value) => set("objective", value)}
          hint={source("objective")}
          error={errors.objective}
          mediaBeside
          options={goals.map((goal) => {
            const Icon = goalIcons[goal.value as keyof typeof goalIcons];
            const media = (
              <span className="grid size-9 place-items-center rounded-[11px] bg-seashell text-rusty-spice group-has-checked/choice:bg-card">
                <Icon aria-hidden="true" className="size-5" />
              </span>
            );
            return { ...goal, media };
          })}
        />
      </BriefSection>

      <BriefSection number={3} title="Creative direction">
        <ChoiceGroup
          legend="How should we photograph the product?"
          legendHidden
          name="presentation_mode"
          required
          disabled={locked.includes("presentation_mode")}
          value={brief.presentation_mode}
          onValueChange={(value) => set("presentation_mode", value)}
          hint={source("presentation_mode")}
          error={errors.presentation_mode}
          options={photoStyles.map((style) => ({
            value: style.value,
            label: style.label,
            description: style.description,
            media: (
              <span className="relative block aspect-[6/5] overflow-hidden max-sm:aspect-square rounded-[10px] bg-seashell">
                <Image src={`/landing/${art.image}${style.suffix}.webp`} alt="" fill sizes="(min-width: 1024px) 22vw, 90vw" className="object-cover" style={{ objectPosition: style.suffix ? "center" : art.position }} />
              </span>
            ),
          }))}
        />
      </BriefSection>
    </>
  );
}

const billingCodes = new Set(["no_capacity", "insufficient_credits"]);

/** The way out when a refusal is about the plan's limits or credits. */
export function BillingHint({ code }: { code?: string }) {
  if (!billingCodes.has(code ?? "")) return null;
  return (
    <p>
      <Link href="/billing">See plans and credits</Link>
    </p>
  );
}

/** Guidance for the plan draft only. The campaign does not store any of it. */
export function PlanningSection({ brief, set, disabled, occasions, note }: BriefProps & { occasions: OccurrenceOut[] | null; note: string }) {
  return (
    <BriefSection number={4} title="Dates and budget">
      <p className="-mt-2 mb-5 text-sm text-muted-foreground">{note}</p>
      <div className="grid gap-5">
        <FieldRow>
          <FormField label="Occasion" htmlFor="occasion" hint={occasions ? undefined : "Your occasions could not be loaded. Reload to choose one, or carry on without."}>
            <NativeSelect id="occasion" name="occasion" disabled={disabled} value={brief.occasion} onChange={(e) => set("occasion", e.target.value)}>
              <NativeSelectOption value="">No occasion</NativeSelectOption>
              {occasions?.map((o) => (
                <NativeSelectOption key={occasionRef(o)} value={occasionRef(o)}>
                  {o.name} · {formatDay(o.date)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="Start date" htmlFor="starts_on">
            <Input id="starts_on" name="starts_on" type="date" disabled={disabled} value={brief.starts_on} onChange={(e) => set("starts_on", e.target.value)} />
          </FormField>
        </FieldRow>
        <div className="grid gap-4 sm:grid-cols-[1fr_1fr_7rem]">
          <FormField label="Budget type" htmlFor="budget_kind">
            <NativeSelect id="budget_kind" name="budget_kind" disabled={disabled} value={brief.budget_kind} onChange={(e) => set("budget_kind", e.target.value)}>
              <NativeSelectOption value="lifetime">Lifetime</NativeSelectOption>
              <NativeSelectOption value="daily">Daily</NativeSelectOption>
            </NativeSelect>
          </FormField>
          <FormField label="Budget amount" htmlFor="budget">
            <Input id="budget" name="budget" type="number" min={1} max={MAX_BUDGET} step={1} inputMode="numeric" disabled={disabled} value={brief.budget} onChange={(e) => set("budget", e.target.value)} />
          </FormField>
          <FormField label="Currency" htmlFor="currency">
            <NativeSelect id="currency" name="currency" disabled={disabled} value={brief.currency} onChange={(e) => set("currency", e.target.value)}>
              {currencies.map((code) => (
                <NativeSelectOption key={code} value={code}>
                  {code}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <FormField label="Notes for the planner" htmlFor="notes" optional>
          <Textarea id="notes" name="notes" rows={2} maxLength={1000} disabled={disabled} value={brief.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Who you want to reach, offers to mention" />
        </FormField>
      </div>
    </BriefSection>
  );
}
