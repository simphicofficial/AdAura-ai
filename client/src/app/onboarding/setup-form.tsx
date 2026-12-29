"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { TwinLoader } from "@/components/brand/twin-loader";
import { TwinLogo } from "@/components/brand/twin-logo";
import { saveSetup } from "@/features/brand/actions";
import { OWN_LINE_MAX, stepFields, toBrandFields } from "@/features/brand/setup";
import { useCreateBusiness } from "@/features/organization/use-create-business";
import OnboardingLoading from "./loading";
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
  Promotional:'M3 12V4h8l10 10-8 8zM7.5 8.5h.1'
};
const groups = {
  role:['Business owner','Marketer','Designer','Agency partner','Other'],
  products:["Clothing", "Footwear", "Bags", "Jewelry", "Watches", "Other accessories"],
  size:['Just me','2–5','6–20','21–50','51+'],
  goal:['Drive sales','Get more visits','Build awareness'],
  language:['English','Roman Urdu','Urdu'],
  voice:['Warm','Confident','Minimal','My own words'],
  style:['Lifestyle','Studio','Promotional']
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

/** The overview reads the same key for the open business. */
const keyOf = (userId: string, business: string | null) => ["adaura-setup-v1", userId, business].filter(Boolean).join(":");

/** Plays while the last step is saved, and opens the workspace once both are done. */
function PreparingWorkspace({ saved }: { saved: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    const timer = window.setTimeout(() => setPlayed(true), 2700);
    return () => {
      window.clearTimeout(timer);
      dialog?.close();
    };
  }, []);
  useEffect(() => {
    // Fetched once the answers are saved, so the overview never opens with the ones before them.
    if (saved) router.prefetch("/desk");
  }, [saved, router]);
  useEffect(() => {
    if (saved && played) router.replace("/desk");
  }, [saved, played, router]);

  return (
    <dialog ref={ref} className="ov-prep" aria-labelledby="prep-title" onCancel={(event) => event.preventDefault()}>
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

type Props = {
  userId: string;
  /** The open business, or null for somebody new: the setup creates it once it has a name. */
  business: string | null;
  /** The answers the business has saved, by the form's own names. */
  values: Record<string, string | string[]>;
  revision: number;
  startAt: number;
  /** Open the dashboard instead. Read once: Clerk renders the page again while a business is created, and the form must stay. */
  toDashboard?: boolean;
};

/** Starts a fresh form for every business, except the one that this form has just created. */
export function Setup(props: Props) {
  const [created, setCreated] = useState<string | null>(null);
  const [leaving] = useState(props.toDashboard);
  const router = useRouter();
  useEffect(() => {
    if (leaving) router.replace("/desk");
  }, [leaving, router]);
  if (leaving) return <OnboardingLoading />;
  const own = !props.business || props.business === created;
  return <SetupForm key={own ? "new" : props.business} {...props} onCreated={setCreated} />;
}

/**
 * The three-step setup (FR-016 to FR-019). Each step is saved to the brand profile. Role, team size, goal and
 * first name are not part of the profile, so they stay in this browser, where the overview uses them.
 */
function SetupForm({ userId, business, values, revision, startAt, onCreated }: Props & { onCreated: (id: string) => void }) {
  const router = useRouter();
  const createBusiness = useCreateBusiness();
  const open = useRef(business);
  const form = useRef<HTMLFormElement>(null);
  const [step, setStep] = useState(startAt);
  const current = useRef(revision);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState("");
  const [sample, setSample] = useState(() => caption(new FormData()));
  const navigating = useRef(false);

  useEffect(() => {
    const node = form.current;
    if (!node) return;
    try {
      const kept = JSON.parse(localStorage.getItem(keyOf(userId, open.current)) || "null");
      // This browser's answers can be read only once the page is open.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (!open.current && kept?.step === 1) setStep(1);
      const answers = { ...kept?.values, ...values };
      for (const field of node.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea")) {
        const value = answers[field.name];
        if (field instanceof HTMLInputElement && field.type === "checkbox") {
          field.checked = Array.isArray(value) && value.includes(field.value);
        } else if (field instanceof HTMLInputElement && field.type === "radio") {
          if (field.value === value) field.checked = true;
        } else if (typeof value === "string") {
          field.value = value.slice(0, field.maxLength);
        }
      }
      setSample(caption(new FormData(node)));
    } catch {
      // Unreadable browser values must not prevent setup.
    }
    // Only when the form opens: a later save must not put older answers back over what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  function focus(input: string) {
    form.current?.querySelector<HTMLElement>(`[name="${input}"]`)?.focus();
  }

  /** Keeps in this browser what the brand profile has no place for, or every answer while there is no business. */
  function remember(at = step) {
    if (!form.current) return;
    const data = new FormData(form.current);
    const names = open.current ? ["role", "size", "goal", "owner"] : [...new Set(data.keys())];
    const kept = { ...Object.fromEntries(names.map((name) => [name, data.get(name)])), products: data.getAll("products") };
    try {
      localStorage.setItem(keyOf(userId, open.current), JSON.stringify({ step: at, values: kept }));
    } catch {
      // The brand profile is what counts; without storage the overview shows its defaults.
    }
  }

  /** Makes sure there is a business to save to, named after the brand. False when it could not be created. */
  async function ensureBusiness() {
    if (open.current) return true;
    if (!form.current || busy) return false;
    const data = new FormData(form.current);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const name = text("brand") || (text("owner") ? `${text("owner")}’s business` : "My business");
    setBusy(true);
    try {
      const id = await createBusiness(name, onCreated);
      localStorage.removeItem(keyOf(userId, null));
      open.current = id;
      return true;
    } catch {
      setNotice("Your business could not be created. Check your connection and try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Saves the answers so far. True when the API took them; otherwise the reason is on screen. */
  async function save(action: "save" | "skip" | "finish") {
    if (!(await ensureBusiness()) || !form.current || busy) return false;
    const data = new FormData(form.current);
    remember();
    setBusy(true);
    const result = await saveSetup({ action, step, expectedRevision: current.current, fields: toBrandFields(data, step) }).catch(() => null);
    setBusy(false);
    if (result?.status === "saved") {
      current.current = result.revision;
      return true;
    }
    const field = Object.keys(result?.fieldErrors ?? {})[0];
    const at = stepFields.findIndex((fields) => fields.some((each) => each.field === field));
    if (at >= 0 && at !== step) setStep(at);
    setNotice((field && result?.fieldErrors?.[field]) || result?.message || "Your answers could not be saved. Try again.");
    if (at >= 0) requestAnimationFrame(() => focus(stepFields[at].find((each) => each.field === field)!.input));
    return false;
  }

  /** Keeps the answers so far and opens the dashboard; the setup opens again at this step. */
  async function leave() {
    if (await save("skip")) router.push("/desk");
  }

  async function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const answers = toBrandFields(new FormData(event.currentTarget), step);
    const gap = stepFields[step].find(({ field }) => !answers[field]);
    if (gap) {
      setNotice(gap.field === "brand_voice" ? "Write a line in your own style to continue." : gap.missing);
      focus(gap.field === "brand_voice" ? "caption" : gap.input);
      return;
    }
    if (step === 0 && !open.current) {
      remember(1);
      show(1);
      return;
    }
    if (step < 2) {
      if (await save("save")) show(step + 1);
      return;
    }
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!still) setPreparing(true);
    if (!(await save("finish"))) setPreparing(false);
    else if (still) router.replace("/desk");
    else setSaved(true);
  }

  return (
    <div className="setup-screen">
      <header>
        <TwinLogo className="brand" href="/" />
        <div className="status">
          <button type="button" id="save" disabled={busy} onClick={leave}>Save and finish later</button>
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
            <label>What makes your products special?<textarea name="description" rows={3} maxLength={2000} placeholder="e.g. Hand-embroidered lawn suits, stitched in Lahore"></textarea></label>
            <fieldset><legend>Team size</legend><Options name="size" /></fieldset>
            <label>Your name<input name="owner" autoComplete="given-name" placeholder="e.g. Amna" maxLength={60} /></label>
          </section>
          <section hidden={step !== 1}>
            <h1 tabIndex={-1}>Plan your <em>first campaign.</em></h1>
            <p>Give AdAura a starting point for your campaign brief.</p>
            <label>Brand name<input name="brand" autoComplete="organization" placeholder="e.g. Noor Threads" maxLength={120} /></label>
            <fieldset><legend>What’s your main goal?</legend><Options name="goal" /></fieldset>
            <label>Who do you want to reach?<textarea name="audience" rows={3} maxLength={2000} placeholder="e.g. Shoppers looking for everyday leather bags"></textarea></label>
            <label>Primary market<input name="market" placeholder="e.g. Lahore, Pakistan" maxLength={100} /></label>
            <label>Monthly ad budget in USD<input name="budget" inputMode="decimal" placeholder="e.g. 500" maxLength={16} /></label>
          </section>
          <section hidden={step !== 2}>
            <h1 tabIndex={-1}>Give your ads <em>a voice.</em></h1>
            <p>Choose a language and tone to preview a sample caption.</p>
            <fieldset><legend>Ad language</legend><Options name="language" /></fieldset>
            <fieldset><legend>Brand voice</legend><Options name="voice" /></fieldset>
            <label hidden={!sample.custom} id="custom">Your sample caption<textarea name="caption" rows={2} placeholder="Write a line in your own style" maxLength={OWN_LINE_MAX}></textarea></label>
            <div className="example"><small>Sample ad copy</small><output aria-live="polite" dir="auto" lang={sample.lang}>{sample.text}</output></div>
            <fieldset><legend>Picture style</legend><Options name="style" /></fieldset>
          </section>
          <div id="notice" role="alert">{notice}</div>
        </form>
      </main>
      <footer>
        <Link href="/desk" onClick={(event) => {
          // The dashboard needs a business, so somebody new gets one first.
          if (open.current) return;
          event.preventDefault();
          void leave();
        }}>Skip setup</Link>
        <div>
          <button id="back" type="button" hidden={!step} disabled={busy} onClick={() => show(step - 1)}>Back</button>
          <button className="next" type="submit" form="setup" disabled={busy}>
            <span>{busy ? "Saving…" : step === 2 ? "Finish setup" : "Continue"}</span>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 12h16m-7-7 7 7-7 7" />
            </svg>
          </button>
        </div>
      </footer>
      {preparing && <PreparingWorkspace saved={saved} />}
    </div>
  );
}
