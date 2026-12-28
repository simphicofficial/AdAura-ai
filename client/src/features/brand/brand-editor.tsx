"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronsUpDown, Globe, Shirt, Store, Users, Palette, Wallet, type LucideIcon } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { saveBrand, type BrandActionState } from "./actions";
import type { BrandValues } from "./brand-form";
import { BrandPreview, languages, Picture, styles, voices } from "./brand-preview";
import { remember, setupDefaults, useLocalValue } from "./brand-local";

const categories = ["Ready-to-wear", "Bridal and formal", "Modest wear", "Menswear", "Unisex clothing", "Footwear", "Bags", "Jewelry", "Watches", "Other accessories"];
const tabs = [["details","Brand details"], ["creative","Ad style"], ["planning","Planning"]];
const styleKeys = ["copy_language", "brand_voice", "visual_treatment"];

export function BrandHeading({ icon: Icon, title, detail }: { icon: LucideIcon; title: string; detail: string }) {
  return <div className="brand-heading">
    <span><Icon size={21} strokeWidth={1.75} fill="currentColor" fillOpacity={0.16} /></span>
    <div><h2>{title}</h2><div>{detail}</div></div>
  </div>;
}

type Props = {
  values: BrandValues;
  revision: number;
  scope: string;
  canEdit: boolean;
  initialTab?: string;
  references: ReactNode;
};

function normalise(value: string) {
  return value.toLowerCase().replaceAll(" ", "_");
}

export function BrandEditor({ values, revision, scope, canEdit, initialTab, references }: Props) {
  const [tab, setTab] = useState(["planning","budget","competitors"].includes(initialTab ?? "") ? "planning" : initialTab === "creative" ? "creative" : "details");
  const [patch, setPatch] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [state, setState] = useState<BrandActionState>({ status: "idle" });
  const [notice, setNotice] = useState("");
  const controls = useRef<HTMLDivElement>(null);
  const setup = setupDefaults(useLocalValue("adaura-setup-v1:" + scope));
  const styleKey = "adaura-brand-style-v1:" + scope;
  const localStyle = useLocalValue(styleKey);
  const language = normalise(values.copy_language || setup.copy_language || "roman_urdu");
  const voice = values.brand_voice || setup.brand_voice || "Warm";
  const treatment = normalise(values.visual_treatment || setup.visual_treatment || "lifestyle");
  const base = {
    brand_name: values.brand_name || setup.brand_name || "",
    fashion_category: values.fashion_category || setup.fashion_category || categories[0],
    product_description: values.product_description || setup.product_description || "",
    target_audience: values.target_audience || setup.target_audience || "",
    primary_market: values.primary_market || setup.primary_market || "",
    copy_language: language === "en" ? "english" : language,
    brand_voice: voice === "Warm" ? voices[0][0] : voices.find(([,label]) => label === voice)?.[0] ?? voice,
    visual_treatment: localStyle === "product_only" ? "product_only" : treatment,
    monthly_budget: values.monthly_budget ? Number(values.monthly_budget).toLocaleString("en-US", { maximumFractionDigits: 2 }) : "",
  };
  const draft = { ...base, ...patch };
  const change = (key: string, value: string) => {
    setPatch(current => ({ ...current, [key]: value }));
    setNotice("Unsaved changes");
    setState({ status: "idle" });
  };
  function select(value: string) {
    setTab(value);
    const url = new URL(window.location.href);
    if (value === "details") url.searchParams.delete("tab");
    else url.searchParams.set("tab", value);
    window.history.replaceState(window.history.state, "", url);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || pending) return;
    if (!draft.brand_name.trim()) {
      select("details");
      setState({ status:"error", message:"Enter your brand name." });
      requestAnimationFrame(() => document.getElementById("brand_name")?.focus());
      return;
    }
    const data = new FormData();
    data.set("expected_revision", String(revision));
    data.set("mode", "editor");
    data.set("intent", "save");
    const localOnly = draft.visual_treatment === "product_only";
    for (const [key, value] of Object.entries(draft)) {
      // The API has no product-only treatment. Leave its existing field untouched.
      if (localOnly && key === "visual_treatment") continue;
      data.set(key, key === "monthly_budget" ? value.replaceAll(",", "") : value);
    }
    setPending(true);
    try {
      const result = await saveBrand({ status:"idle" }, data);
      setState(result);
      if (result.status === "saved") {
        const stored = remember(styleKey, localOnly ? "product_only" : null);
        setNotice(!stored && (localOnly || localStyle) ? "Picture style could not be saved locally" :
          localOnly ? "Saved · Product only on this browser" : "Saved");
      } else {
        const key = Object.keys(result.fieldErrors ?? {})[0];
        if (key) select(styleKeys.includes(key) ? "creative" : key === "monthly_budget" ? "planning" : "details");
      }
    } catch {
      setState({ status: "error", message: "Unable to save. Try again." });
    } finally {
      setPending(false);
    }
  }

  function field(key: keyof typeof base, label: string, rows?: number) {
    const Icon = key === "fashion_category" ? Shirt : key === "monthly_budget" ? Wallet : key === "primary_market" ? Globe : null;
    const error = state.fieldErrors?.[key];
    const props = { id:key, name:key, value:draft[key], "aria-invalid":!!error, "aria-describedby":error ? key+"-error" : undefined };
    return <div className="brand-field">
      <label htmlFor={key}>{label}</label>
      <div className="brand-control">
        {Icon && <Icon size={17} aria-hidden strokeWidth={1.75} />}
        {key === "fashion_category" ? <>
          <select {...props} onChange={e => change(key,e.target.value)}>
            {[...new Set([...categories, draft.fashion_category])].map(c => <option key={c}>{c}</option>)}
          </select>
          <ChevronsUpDown size={16} strokeWidth={1.75} aria-hidden />
        </> : rows ? <textarea {...props} rows={rows} maxLength={2000} onChange={e => change(key,e.target.value)} /> :
          <input {...props} type="text" maxLength={key === "brand_name" ? 120 : 200} inputMode={key === "monthly_budget" ? "decimal" : "text"}
            onChange={e => change(key,e.target.value)} />}
      </div>
      {error && <p className="text-danger" id={key+"-error"}>{error}</p>}
    </div>;
  }

  function choices(key: "copy_language" | "brand_voice" | "visual_treatment", title: string, options: string[][]) {
    const pictures = key === "visual_treatment";
    return <div className="brand-group">
      <div className="brand-label" id={key}>{title}</div>
      <div role="radiogroup" aria-labelledby={key}>
        {options.map(([value, label, sample]) => <label className={pictures ? "pc" : "rc"} key={value}>
          <input type="radio" className="brand-radio" name={key} value={value} checked={draft[key] === value} onChange={() => change(key,value)} />
          {pictures ? <Picture treatment={value} category={draft.fashion_category} /> :
            <span><strong>{label}</strong><span lang={value === "urdu" ? "ur" : undefined}>{sample}</span></span>}
          <span className="brand-mark"><Check size={13} strokeWidth={3} aria-hidden /></span>
          {pictures && <span>{label}</span>}
        </label>)}
      </div>
      {state.fieldErrors?.[key] && <p className="text-danger">{state.fieldErrors[key]}</p>}
    </div>;
  }

  return (
    <div className="brand-page">
      <header>
        <div><h1>Brand <em>profile.</em></h1><p>Set the defaults for new campaigns. Existing campaigns stay the same.</p></div>
        <div className="brand-save">
          <span role="status">{notice}{state.status === "saved" && <span className="sr-only"> Brand profile saved</span>}</span>
          {canEdit ? <button form="brand-form" className="b" disabled={pending}>{pending ? "Saving…" : "Save changes"}</button> : <span>View only</span>}
        </div>
      </header>
      {state.status === "error" && <div role="alert" className="text-sm text-danger">
        {state.message} {state.code === "stale_revision" && <button className="underline" onClick={() => location.reload()}>Reload</button>}
      </div>}
      <div className="brand-layout">
        <Tabs ref={controls} value={tab} onValueChange={select} className="brand-editor">
          <TabsList aria-label="Profile sections" className="brand-tabs">
            {tabs.map(([key,label]) => <TabsTrigger key={key} value={key}>{label}</TabsTrigger>)}
          </TabsList>
          <form id="brand-form" onSubmit={submit}>
            <fieldset disabled={!canEdit || pending}>
              <TabsContent value="details"><div id="identity">
                <section className="brand-card">
                  <BrandHeading icon={Store} title="Brand identity" detail="Who you are and what you sell." />
                  <div className="brand-fields">
                    {field("brand_name","Brand name")}
                    {field("fashion_category","Fashion category")}
                    {field("product_description","What you sell",3)}
                  </div>
                </section>
                <section className="brand-card">
                  <BrandHeading icon={Users} title="Audience" detail="Who your ads should reach." />
                  <div className="brand-fields">
                    {field("target_audience","Target audience",2)}
                    {field("primary_market","Market")}
                  </div>
                </section>
              </div></TabsContent>
              <TabsContent value="creative"><section className="brand-card" id="creative">
                <BrandHeading icon={Palette} title="Creative preferences" detail="How your ads should sound and look." />
                <div className="brand-fields">
                  {choices("copy_language","Ad language",languages)}
                  {choices("brand_voice","Voice",voices)}
                  {choices("visual_treatment","Picture style",styles)}
                </div>
              </section></TabsContent>
              <TabsContent value="planning"><section className="brand-card">
                <BrandHeading icon={Wallet} title="Budget" detail="A planning figure. It never spends anything." />
                <div className="brand-fields">{field("monthly_budget","Monthly advertising budget in PKR")}</div>
              </section></TabsContent>
            </fieldset>
          </form>
          <div hidden={tab !== "planning"} className="brand-references">{references}</div>
        </Tabs>
        <BrandPreview draft={draft} creative={tab === "creative"} onEdit={() => {
          select(tab === "creative" ? "details" : "creative");
          requestAnimationFrame(() => {
            const active = controls.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
            active?.focus();
            active?.scrollIntoView({ block:"center" });
          });
        }} />
      </div>
    </div>
  );
}
