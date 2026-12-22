"use client";

import { useState } from "react";
import { DecisionPanel } from "@/components/app/page";
import { CheckIcon, EditIcon, SparkleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { CostTag, ScoreChip } from "@/features/preview/preview-notice";
import { rates, type CopyVariant } from "@/features/preview/sample";
import { cn } from "@/lib/utils";
import { HistorySheet } from "./history-sheet";

const limits = { headline: 40, primary: 125, description: 30 } as const;
const ctas = ["Shop now", "Learn more", "Order now", "Send message"];

function Counter({ value, max }: { value: string; max: number }) {
  const over = value.length > max;
  return (
    <span className={cn("text-xs tabular-nums", over ? "font-bold text-sun" : "text-panel-muted")}>
      {value.length} / {max}
      {over && " · longer than Facebook Feed shows"}
    </span>
  );
}

/**
 * Ad copy & caption (FR-050–057, FR-062–065): one tab per text variant, editable fields with Feed
 * length hints, rewrite with a tone (billable) and manual edits (free), and the chosen text for review.
 */
export function CopyPanel({
  variants,
  selected,
  onSelect,
  canEdit,
}: {
  variants: CopyVariant[];
  selected: string;
  onSelect: (id: string) => void;
  canEdit: boolean;
}) {
  const [items, setItems] = useState(variants);
  const [active, setActive] = useState(variants[0]?.id ?? "");
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const item = items.find((v) => v.id === active) ?? items[0];
  if (!item) return null;
  const urdu = item.language === "Urdu";

  function update(patch: Partial<CopyVariant>) {
    setItems(items.map((v) => (v.id === item.id ? { ...v, ...patch } : v)));
    setDirty(true);
    setNote(null);
  }

  const field = "w-full rounded-xl border-[1.5px] border-white/15 bg-white/[0.06] px-3.5 py-2.5 text-sm text-white placeholder:text-white/40 focus-visible:border-white/60 focus-visible:ring-4 focus-visible:ring-white/15 focus-visible:outline-none";

  return (
    <DecisionPanel aria-labelledby="copy-title" className="gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="copy-title" className="text-xl font-extrabold">
          Ad copy &amp; caption
        </h2>
        <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-bold">{item.language}</span>
      </div>
      <div role="tablist" aria-label="Text variants" className="flex gap-1 rounded-xl bg-white/[0.07] p-1">
        {items.map((v) => (
          <button
            key={v.id}
            role="tab"
            type="button"
            aria-selected={v.id === item.id}
            onClick={() => {
              setActive(v.id);
              setDirty(false);
              setNote(null);
            }}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm font-bold",
              v.id === item.id ? "bg-white text-foreground" : "text-panel-muted hover:text-white",
            )}
          >
            {v.id === selected && <CheckIcon className="size-3.5" strokeWidth={2.6} aria-label="chosen" />}
            {v.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" aria-label={item.label} className="grid gap-3.5" lang={urdu ? "ur" : undefined} dir={urdu ? "rtl" : undefined}>
        <p className="text-xs text-panel-muted" dir="ltr">
          Tone: {item.tone} · version {item.version}
        </p>
        <label className="grid gap-1.5 text-sm font-bold">
          <span className="flex items-baseline justify-between gap-2" dir="ltr">
            Headline <Counter value={item.headline} max={limits.headline} />
          </span>
          <input className={field} value={item.headline} onChange={(e) => update({ headline: e.target.value })} readOnly={!canEdit} />
        </label>
        <label className="grid gap-1.5 text-sm font-bold">
          <span className="flex items-baseline justify-between gap-2" dir="ltr">
            Primary text <Counter value={item.primary} max={limits.primary} />
          </span>
          <textarea className={cn(field, "min-h-24 leading-relaxed")} value={item.primary} onChange={(e) => update({ primary: e.target.value })} readOnly={!canEdit} />
        </label>
        <label className="grid gap-1.5 text-sm font-bold">
          <span className="flex items-baseline justify-between gap-2" dir="ltr">
            Description <Counter value={item.description} max={limits.description} />
          </span>
          <input className={field} value={item.description} onChange={(e) => update({ description: e.target.value })} readOnly={!canEdit} />
        </label>
        <div className="grid gap-3.5 sm:grid-cols-2" dir="ltr">
          <label className="grid gap-1.5 text-sm font-bold">
            Hashtags
            <input
              className={field}
              value={item.hashtags.join(" ")}
              onChange={(e) => update({ hashtags: e.target.value.split(/\s+/).filter(Boolean) })}
              readOnly={!canEdit}
            />
          </label>
          <label className="grid gap-1.5 text-sm font-bold">
            Call to action
            <NativeSelect value={item.cta} onChange={(e) => update({ cta: e.target.value })} disabled={!canEdit} className="[&_[data-slot=native-select]]:border-white/15 [&_[data-slot=native-select]]:bg-white/[0.06] [&_[data-slot=native-select]]:text-white [&_svg]:text-white/60">
              {ctas.map((cta) => (
                <NativeSelectOption key={cta} value={cta} className="text-foreground">
                  {cta}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        </div>
      </div>

      {item.review && (
        <div className="grid gap-1.5 rounded-xl bg-white/[0.07] p-3.5 text-sm">
          <span className="flex items-center gap-2 font-bold">
            Review <ScoreChip score={item.review.score} />
          </span>
          <span className="text-panel-muted">{item.review.reason}</span>
        </div>
      )}

      <div aria-live="polite" className="empty:hidden text-sm font-bold text-sun">
        {note}
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="inverse"
            size="sm"
            disabled={!dirty}
            onClick={() => {
              update({ version: item.version + 1 });
              setDirty(false);
              setNote(`Saved as version ${item.version + 1}. Version ${item.version} stays in the history.`);
            }}
          >
            <EditIcon />
            Save edit
          </Button>
          <CostTag credits={0} className="bg-white/10 text-white" />
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setNote("Rewriting… the current text stays until the new version is ready.");
            }}
          >
            <label className="sr-only" htmlFor="rewrite-tone">
              Rewrite tone
            </label>
            <NativeSelect id="rewrite-tone" size="sm" defaultValue={item.tone} className="w-auto [&_[data-slot=native-select]]:h-9 [&_[data-slot=native-select]]:border-white/15 [&_[data-slot=native-select]]:bg-white/[0.06] [&_[data-slot=native-select]]:text-white [&_svg]:text-white/60">
              {["Elegant & warm", "Confident & expressive", "Minimal & understated"].map((tone) => (
                <NativeSelectOption key={tone} value={tone} className="text-foreground">
                  {tone}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Button type="submit" size="sm" variant="secondary" className="bg-white/10 text-white hover:bg-white/15">
              <SparkleIcon />
              Rewrite
            </Button>
            <CostTag credits={rates.rewrite} className="bg-white/10 text-white" />
          </form>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-panel-border pt-3">
        <HistorySheet
          item={item.label}
          canEdit={canEdit}
          triggerClassName="text-white hover:bg-white/10 hover:text-white"
          entries={[
            { version: item.version, what: "Current text", who: "AdAura", when: "2026-12-11T09:02:00Z", current: true },
            ...(item.version > 1 ? [{ version: 1, what: "Generated in the set", who: "AdAura", when: "2026-12-11T09:02:00Z" }] : []),
          ]}
          onRestore={(version) => setNote(`Version ${version} restored as a new version.`)}
        />
        {canEdit && (
          <Button size="sm" variant={item.id === selected ? "sun" : "inverse"} onClick={() => onSelect(item.id)} aria-pressed={item.id === selected}>
            <CheckIcon strokeWidth={2.4} />
            {item.id === selected ? `${item.label} chosen` : `Choose ${item.label}`}
          </Button>
        )}
      </div>
    </DecisionPanel>
  );
}
