"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { TwinLoader } from "@/components/brand/twin-loader";
import { TwinLogo } from "@/components/brand/twin-logo";
import "./onboarding.css";

const paths: Record<string, string> = {
  Clothing:'M8 3 2 6l2 5 3-1v11h10V10l3 1 2-5-6-3a4 4 0 0 1-8 0Z',
  Footwear:'M3 7h4q2 5 6 3l3 3 5 1v5H3zM3 16h18M11 11l-1 2m5-1-1 2',
  Bags:'M4 8h16l1 13H3zM8 10V6a4 4 0 0 1 8 0v4',
  Jewelry:'M2 9l5-5h10l5 5-10 12zM2 9h20M9 4 7 9l5 12 5-12-2-5',
  Watches:'M8 6l1-4h6l1 4M8 18l1 4h6l1-4M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0M12 8v4l3 1',
  'Other accessories':'M4 12l2-7h2m12 7-2-7h-2M2 12h8v3a4 4 0 0 1-8 0zM14 12h8v3a4 4 0 0 1-8 0zM10 13q2-2 4 0',
  'Drive sales':'M2 4h3l3 12h11l3-9H6M10 20h.1M18 20h.1',
  'Get more visits':'M4 3l16 8-7 2-2 7zM13 13l7 7',
  'Build awareness':'M3 9h5l12-5v16L8 15H3zM8 9v6l2 6H6l-2-6',
  Lifestyle:'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 8h.1',
  Studio:'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  'Product only':'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10'
};
const groups = {
  role:['Business owner','Marketer','Designer','Agency partner','Other'],
  products:["Clothing", "Footwear", "Bags", "Jewelry", "Watches", "Other accessories"],
  size:['Just me','2–5','6–20','21–50','51+'],
  goal:['Drive sales','Get more visits','Build awareness'],
  language:['English','Roman Urdu','Urdu'],
  voice:['Warm','Confident','Minimal','My own words'],
  style:['Lifestyle','Studio','Product only']
};
const examples: Record<string, string[]> = {
  English:['A little something new for your everyday style.','Make the new collection yours.','New arrivals. Everyday essentials.'],
  'Roman Urdu':['Aap ke roz ke andaaz ke liye kuch naya.','Nayi collection, apna andaaz dikhaayein.','Naya andaaz. Har din.'],
  Urdu:['آپ کے روزمرہ انداز کے لیے کچھ نیا۔','نئی کلیکشن سے اپنا انداز دکھائیں۔','نیا انداز۔ ہر دن۔']
};

function Options({ name }: { name: keyof typeof groups }) {
  const multi = name === "products";
  return (
    <div id={name} className={paths[groups[name][0]] ? "cards" : "chips"}>
      {groups[name].map((value, index) => (
        <label key={value} className="choice">
          <input type={multi ? "checkbox" : "radio"} name={name} value={value} defaultChecked={!multi && index === 0} />
          {paths[value] && (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d={paths[value]} />
            </svg>
          )}
          {value}
        </label>
      ))}
    </div>
  );
}

function caption(data: FormData) {
  const language = String(data.get("language") || "English");
  const voice = groups.voice.indexOf(String(data.get("voice") || "Warm"));
  const custom = voice === 3;
  return {
    custom,
    lang: language === "Urdu" ? "ur" : language === "Roman Urdu" ? "ur-Latn" : "en",
    text: custom ? String(data.get("caption") || "Your caption will appear here.") : examples[language][voice],
  };
}

function PreparingWorkspace() {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    const timer = window.setTimeout(() => router.replace("/desk"), 2700);
    return () => {
      window.clearTimeout(timer);
      dialog?.close();
    };
  }, [router]);

  return (
    <dialog ref={ref} className="ov-prep" aria-labelledby="prep-title" onCancel={() => router.replace("/desk")}>
      <div className="prep-content">
        <TwinLoader />
        <h2 id="prep-title">Preparing your <em>workspace.</em></h2>
        <div className="prep-status" aria-hidden="true">
          {["Setting up your brand profile", "Personalizing your creative studio", "Selecting campaign ideas"].map((label, i) => (
            <span key={label} style={{ animationDelay: i * 900 + "ms" }}>{label}</span>
          ))}
        </div>
        <div className="prep-track" />
      </div>
    </dialog>
  );
}

export function SetupPreview({ storageKey }: { storageKey: string }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [step, setStep] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState("");
  const [sample, setSample] = useState(() => caption(new FormData()));
  const navigating = useRef(false);

  useEffect(() => {
    const node = form.current;
    if (!node) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
      if (!saved?.values) return;
      for (const field of node.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea")) {
        const value = saved.values[field.name];
        if (field instanceof HTMLInputElement && field.type === "checkbox") {
          field.checked = Array.isArray(value) && value.includes(field.value);
        } else if (field instanceof HTMLInputElement && field.type === "radio") {
          if (field.value === value) field.checked = true;
        } else if (typeof value === "string") {
          field.value = value.slice(0, field.maxLength);
        }
      }
      setSample(caption(new FormData(node)));
      if (!saved.complete && [1, 2].includes(saved.step)) setStep(saved.step);
    } catch {
      // An unreadable draft must not prevent setup.
    }
  }, [storageKey]);

  useEffect(() => {
    if (!navigating.current) return;
    navigating.current = false;
    form.current?.querySelector<HTMLElement>("section:not([hidden]) h1")?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [step]);

  function show(next: number) {
    navigating.current = true;
    setNotice("");
    setStep(next);
  }

  function save(complete: boolean) {
    if (!form.current) return;
    const data = new FormData(form.current);
    const values = { ...Object.fromEntries(data), products: data.getAll("products") };
    try {
      localStorage.setItem(storageKey, JSON.stringify({ step, complete, values }));
    } catch {
      setNotice("Your browser blocked local storage. Use Skip setup to explore the demo.");
      return;
    }
    if (!complete) router.push("/desk");
    else if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) router.replace("/desk");
    else {
      router.prefetch("/desk");
      setPreparing(true);
    }
  }

  function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!step && !new FormData(event.currentTarget).has("products")) {
      setNotice("Choose at least one product category to continue.");
      form.current?.querySelector<HTMLInputElement>("#products input")?.focus();
      return;
    }
    if (step === 2) save(true);
    else show(step + 1);
  }

  return (
    <div className="setup-screen">
      <header>
        <TwinLogo className="brand" href="/" />
        <div className="status">
          <button type="button" id="save" onClick={() => save(false)}>Save and finish later</button>
          <span aria-live="polite" id="counter">Step {step + 1} of 3</span>
        </div>
        <progress max={3} value={step + 1} aria-label="Setup progress" />
      </header>
      <main>
        <form id="setup" ref={form} onSubmit={advance} onInput={(event) => {
          setNotice("");
          if (step === 2) setSample(caption(new FormData(event.currentTarget)));
        }}>
          <section hidden={step !== 0}>
            <h1 tabIndex={-1}>Tell us about <em>your business.</em></h1>
            <p>Choose what fits your team. You can update these details later.</p>
            <fieldset><legend>Your role</legend><Options name="role" /></fieldset>
            <fieldset><legend>What do you sell? <small>Select all that apply</small></legend><Options name="products" /></fieldset>
            <fieldset><legend>Team size</legend><Options name="size" /></fieldset>
            <label>Your name<input name="owner" autoComplete="given-name" placeholder="e.g. Amna" maxLength={60} /></label>
          </section>
          <section hidden={step !== 1}>
            <h1 tabIndex={-1}>Plan your <em>first campaign.</em></h1>
            <p>Give AdAura a starting point for your campaign brief.</p>
            <label>Brand name<input name="brand" autoComplete="organization" placeholder="e.g. Noor Threads" maxLength={80} /></label>
            <fieldset><legend>What’s your main goal?</legend><Options name="goal" /></fieldset>
            <label>Who do you want to reach?<textarea name="audience" rows={3} maxLength={350} placeholder="e.g. Shoppers looking for everyday leather bags"></textarea></label>
            <label>Primary market<input name="market" placeholder="e.g. Lahore, Pakistan" maxLength={100} /></label>
          </section>
          <section hidden={step !== 2}>
            <h1 tabIndex={-1}>Give your ads <em>a voice.</em></h1>
            <p>Choose a language and tone to preview a sample caption.</p>
            <fieldset><legend>Ad language</legend><Options name="language" /></fieldset>
            <fieldset><legend>Brand voice</legend><Options name="voice" /></fieldset>
            <label hidden={!sample.custom} id="custom">Your sample caption<textarea name="caption" rows={2} placeholder="Write a line in your own style" maxLength={240}></textarea></label>
            <div className="example"><small>Sample ad copy</small><output aria-live="polite" dir="auto" lang={sample.lang}>{sample.text}</output></div>
            <fieldset><legend>Picture style</legend><Options name="style" /></fieldset>
          </section>
          <div id="notice" role="alert">{notice}</div>
        </form>
      </main>
      <footer>
        <Link href="/desk">Skip setup</Link>
        <div>
          <button id="back" type="button" hidden={!step} onClick={() => show(step - 1)}>Back</button>
          <button className="next" type="submit" form="setup">
            <span>{step === 2 ? "Finish setup" : "Continue"}</span>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 12h16m-7-7 7 7-7 7" />
            </svg>
          </button>
        </div>
      </footer>
      {preparing && <PreparingWorkspace />}
    </div>
  );
}
