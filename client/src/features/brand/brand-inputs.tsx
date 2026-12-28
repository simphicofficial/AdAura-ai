"use client";

import { Pipette, X } from "lucide-react";
import { RegionIcon, UploadIcon } from "@/components/icons";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { searchPlaces } from "./places";

type FieldProps = {
  id: string;
  name: string;
  required?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
};

/* ───────────────────────── Budget ───────────────────────── */

/** The slider moves in these steps; any exact amount can still be typed. */
export const budgetSteps = [10_000, 25_000, 50_000, 75_000, 100_000, 150_000, 200_000, 300_000, 500_000, 750_000, 1_000_000, 1_500_000, 2_000_000];
const tickLabels = new Map([[10_000, "10k"], [100_000, "100k"], [500_000, "500k"], [2_000_000, "2M"]]);
const compact = (value: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);

function nearestStep(value: number) {
  let best = 0;
  budgetSteps.forEach((step, index) => {
    if (Math.abs(step - value) < Math.abs(budgetSteps[best] - value)) best = index;
  });
  return best;
}

export function BudgetField({ initial, ...field }: FieldProps & { initial: string }) {
  const [amount, setAmount] = useState(initial);
  const numeric = Number(amount);
  const index = Number.isFinite(numeric) && amount !== "" ? nearestStep(numeric) : 5;
  const tier = numeric >= 500_000 ? "Room for several campaigns at once" : numeric >= 100_000 ? "Steady monthly campaigns" : numeric > 0 ? "A focused launch or test" : "Pick a starting point";

  return (
    <div className="grid gap-5 rounded-2xl border border-border bg-muted/60 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[2rem] leading-none font-extrabold tracking-tight tabular-nums">
            {amount && numeric > 0 ? numeric.toLocaleString("en") : "—"}
            <span className="ml-1.5 text-sm font-semibold text-muted-foreground">per month</span>
          </p>
          <p className="mt-1.5 text-sm text-muted-foreground">{tier}</p>
        </div>
        <div className="w-full sm:w-48">
          <Input
            {...field}
            type="number"
            inputMode="numeric"
            min={0}
            step="1"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="e.g. 150000"
            className="text-right font-bold tabular-nums"
          />
        </div>
      </div>
      <div className="grid gap-2 px-1">
        <Slider
          aria-label="Budget range"
          aria-valuetext={numeric > 0 ? `${numeric.toLocaleString("en")} per month` : "Not set"}
          min={0}
          max={budgetSteps.length - 1}
          step={1}
          value={[index]}
          onValueChange={([next]) => setAmount(String(budgetSteps[next]))}
        />
        <div className="relative h-5 text-[0.7rem] font-bold text-muted-foreground" aria-hidden="true">
          {budgetSteps.map((step, i) => (
            <span
              key={step}
              className="absolute flex -translate-x-1/2 flex-col items-center gap-0.5"
              style={{ left: `${(i / (budgetSteps.length - 1)) * 100}%` }}
            >
              <span className={cn("h-1.5 w-0.5 rounded-full", i <= index ? "bg-foreground/50" : "bg-input")} />
              {tickLabels.get(step)}
            </span>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Common budgets">
        {[50_000, 150_000, 300_000, 1_000_000].map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => setAmount(String(preset))}
            aria-pressed={numeric === preset}
            className="h-9 rounded-full border-[1.5px] border-input bg-card px-3.5 text-xs font-bold transition-colors hover:border-foreground/40 aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
          >
            {compact(preset)}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ───────────────────────── Market ───────────────────────── */

function splitMarkets(value: string) {
  return value
    .split(/,|\band\b|&/i)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Places as removable chips plus a search box with suggestions from a bundled list. */
export function MarketField({ initial, placeholder, ...field }: FieldProps & { initial: string; placeholder?: string }) {
  const listId = useId();
  const [chosen, setChosen] = useState<string[]>(() => splitMarkets(initial));
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const suggestions = useMemo(() => searchPlaces(text, chosen, 7), [text, chosen]);
  const value = [...chosen, text.trim()].filter(Boolean).join(", ");

  const add = (name: string) => {
    const clean = name.trim();
    if (clean && !chosen.some((item) => item.toLowerCase() === clean.toLowerCase())) setChosen([...chosen, clean]);
    setText("");
    setActive(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter" && open && (suggestions[active] || text.trim())) {
      event.preventDefault();
      add(suggestions[active]?.name ?? text);
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "Backspace" && !text && chosen.length) {
      setChosen(chosen.slice(0, -1));
    }
  };

  return (
    <div className="relative">
      <input type="hidden" name={field.name} value={value} />
      <div
        className={cn(
          "flex min-h-11 flex-wrap items-center gap-1.5 rounded-xl border-[1.5px] border-input bg-card px-2.5 py-1.5 shadow-xs transition-colors focus-within:border-ring focus-within:ring-4 focus-within:ring-violet/15",
          field["aria-invalid"] && "border-destructive",
        )}
      >
        <RegionIcon className="ml-1 size-[17px] shrink-0 text-muted-foreground" />
        {chosen.map((item) => (
          <span key={item} className="inline-flex h-7 items-center gap-1 rounded-full bg-stage-brief pr-1 pl-2.5 text-xs font-bold text-stage-brief-ink">
            {item}
            <button
              type="button"
              onClick={() => setChosen(chosen.filter((c) => c !== item))}
              className="grid size-5 place-items-center rounded-full hover:bg-white/70"
              aria-label={`Remove ${item}`}
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={field.id}
          role="combobox"
          aria-expanded={open && suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && suggestions[active] ? `${listId}-${active}` : undefined}
          aria-describedby={field["aria-describedby"]}
          aria-invalid={field["aria-invalid"]}
          required={field.required && chosen.length === 0}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKeyDown}
          placeholder={chosen.length ? "Add another place…" : placeholder}
          maxLength={120}
          autoComplete="off"
          className="h-8 min-w-[8rem] flex-1 bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground md:text-sm"
        />
      </div>
      {open && suggestions.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Suggested places"
          className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-72 overflow-y-auto rounded-2xl border border-border bg-popover p-1 shadow-pop"
        >
          {suggestions.map((place, i) => (
            <li
              key={`${place.name}-${place.region}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(event) => {
                event.preventDefault();
                add(place.name);
              }}
              onMouseEnter={() => setActive(i)}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm aria-selected:bg-sun-soft"
            >
              <span className="font-semibold">{place.name}</span>
              <span className="truncate text-xs text-muted-foreground">{place.kind === "country" ? "Country" : place.region}</span>
            </li>
          ))}
          {text.trim() && !suggestions.some((p) => p.name.toLowerCase() === text.trim().toLowerCase()) && (
            <li className="px-3 pt-2 pb-1.5 text-xs text-muted-foreground">Press Enter to add “{text.trim()}” as typed.</li>
          )}
        </ul>
      )}
    </div>
  );
}

/* ───────────────────────── Accent colour ───────────────────────── */

const swatches = [
  { hex: "#176b50", name: "Emerald" },
  { hex: "#7a1f3d", name: "Maroon" },
  { hex: "#b4532a", name: "Terracotta" },
  { hex: "#c99a2e", name: "Mustard gold" },
  { hex: "#1f3a68", name: "Navy" },
  { hex: "#5b3f8c", name: "Royal purple" },
  { hex: "#d4717f", name: "Rose" },
  { hex: "#1d1b1f", name: "Charcoal" },
];

const hexPattern = /^#[0-9a-f]{6}$/i;

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** The most common distinct colours in an image, ignoring near-white, near-black and transparent pixels. */
async function paletteFromImage(file: File): Promise<string[]> {
  const bitmap = await createImageBitmap(file);
  const size = 96;
  const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return [];
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const buckets = new Map<string, { r: number; g: number; b: number; n: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 160) continue;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max > 240 && min > 225) continue; // near white background
    if (max < 18) continue; // near black
    const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.n += 1;
    buckets.set(key, bucket);
  }
  const ranked = [...buckets.values()].sort((a, b) => b.n - a.n).map((c) => [c.r / c.n, c.g / c.n, c.b / c.n].map(Math.round));
  const picked: number[][] = [];
  for (const color of ranked) {
    if (picked.every((p) => Math.hypot(p[0] - color[0], p[1] - color[1], p[2] - color[2]) > 60)) picked.push(color);
    if (picked.length === 6) break;
  }
  return picked.map(([r, g, b]) => toHex(r, g, b));
}

export function AccentField({ initial, ...field }: FieldProps & { initial: string }) {
  const [color, setColor] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [fromLogo, setFromLogo] = useState<string[]>([]);
  const [logo, setLogo] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);

  const apply = (hex: string) => {
    setColor(hex);
    setDraft(hex);
  };
  const onText = (value: string) => {
    const next = value.startsWith("#") ? value : `#${value}`;
    setDraft(next);
    if (hexPattern.test(next)) setColor(next.toLowerCase());
  };
  const readLogo = async (file: File | undefined) => {
    if (!file) return;
    setLogoError(null);
    if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) {
      setLogoError("Choose a PNG, JPG, SVG or WebP image of 5 MB or less.");
      return;
    }
    setReading(true);
    try {
      const colors = await paletteFromImage(file);
      setLogo(URL.createObjectURL(file));
      setFromLogo(colors);
      if (colors[0]) apply(colors[0]);
      if (!colors.length) setLogoError("No clear colours were found in that image. Pick one below instead.");
    } catch {
      setLogoError("That image could not be read. Try a PNG or JPG.");
    } finally {
      setReading(false);
    }
  };

  const onWhite = contrast(color, "#ffffff");
  const textOn = contrast(color, "#ffffff") >= contrast(color, "#1d1b1f") ? "#ffffff" : "#1d1b1f";

  return (
    <div className="grid gap-4 rounded-2xl border border-border bg-muted/60 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={() => pickerRef.current?.click()}
          className="relative grid size-16 shrink-0 place-items-center rounded-2xl shadow-card ring-4 ring-card transition-transform hover:scale-[1.03]"
          style={{ background: color }}
          aria-label="Open the colour picker"
        >
          <Pipette className="size-5" style={{ color: textOn }} aria-hidden="true" />
        </button>
        <input ref={pickerRef} type="color" value={color} onChange={(e) => apply(e.target.value)} className="sr-only" tabIndex={-1} aria-hidden="true" />
        <div className="grid min-w-[10rem] flex-1 gap-1.5">
          <Input
            {...field}
            value={draft}
            onChange={(e) => onText(e.target.value)}
            onBlur={() => setDraft(color)}
            maxLength={7}
            spellCheck={false}
            pattern="#[0-9a-fA-F]{6}"
            className="w-36 font-mono uppercase"
          />
          <p className="text-xs text-muted-foreground">Hex code, for example #176B50.</p>
        </div>
        <div
          className="inline-flex h-10 items-center rounded-full px-4 text-sm font-bold shadow-xs"
          style={{ background: color, color: textOn }}
          aria-hidden="true"
        >
          Shop the collection
        </div>
      </div>

      <div className="grid gap-2">
        <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">Fashion palette</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Suggested accent colours">
          {swatches.map((swatch) => (
            <SwatchButton key={swatch.hex} hex={swatch.hex} label={swatch.name} selected={color === swatch.hex} onPick={apply} />
          ))}
        </div>
      </div>

      <div className="grid gap-2 border-t border-border pt-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={reading}>
            {reading ? <Spinner /> : <UploadIcon />}
            {reading ? "Reading colours…" : logo ? "Try another logo" : "Pick colours from your logo"}
          </Button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo && <img src={logo} alt="Your logo" className="h-10 max-w-24 rounded-lg border border-border bg-card object-contain p-1" />}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => readLogo(e.target.files?.[0])}
          />
        </div>
        <p className="text-xs text-muted-foreground">The logo is read in your browser and is not uploaded or saved.</p>
        {logoError && <p className="text-sm font-medium text-danger" role="alert">{logoError}</p>}
        {fromLogo.length > 0 && (
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colours from your logo">
            {fromLogo.map((hex) => (
              <SwatchButton key={hex} hex={hex} label={hex.toUpperCase()} selected={color === hex} onPick={apply} />
            ))}
          </div>
        )}
      </div>

      {onWhite < 3 && (
        <p className="rounded-xl bg-warning-soft px-3 py-2 text-xs font-semibold text-warning" role="note">
          This colour is light on white ({onWhite.toFixed(1)}:1). AdAura will place dark text on it in ads.
        </p>
      )}
    </div>
  );
}

function SwatchButton({ hex, label, selected, onPick }: { hex: string; label: string; selected: boolean; onPick: (hex: string) => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      title={label}
      onClick={() => onPick(hex)}
      className={cn(
        "size-9 rounded-xl shadow-xs ring-2 ring-card transition-transform hover:scale-110",
        selected && "ring-offset-2 ring-offset-card outline-2 outline-offset-4 outline-foreground",
      )}
      style={{ background: hex }}
    />
  );
}
