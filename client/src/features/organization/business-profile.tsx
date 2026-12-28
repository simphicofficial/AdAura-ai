"use client";

import { useOrganization, useUser } from "@clerk/nextjs";
import { LogOut } from "lucide-react";
import { AccessIcon, AlertsIcon, type AppIcon, ContactIcon, RegionalIcon } from "@/components/icons";
import { createPortal } from "react-dom";
import { remember, useLocalValue } from "../brand/brand-local";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FormMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { saveBusinessSettings } from "@/features/occasions/actions";
import { regionNames } from "@/features/occasions/month";
import type { components } from "@/server/api-schema";
import { useBusinessChange } from "./use-business-change";
import { whileOnline } from "./while-online";

export type BusinessSettings = components["schemas"]["BusinessSettingsOut"];
type Message = { tone: "success" | "error"; text: string };

const timezones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];

/**
 * The business's own details. Name and logo belong to Clerk's organization; region and time zone to
 * /v1/business. One "Save changes" covers the fields that were edited.
 */
export function BusinessProfile({ settings, canManage, owners, teammates, actions }: { teammates: string[]; actions: HTMLDivElement | null; settings: BusinessSettings | null; canManage: boolean; owners: string[] }) {
  const { organization, membership, isLoaded } = useOrganization();
  const { user } = useUser();
  const router = useRouter();
  // null means "not edited": the field follows what is saved.
  const [draft, setDraft] = useState<{ name: string | null; region: string | null; timezone: string | null }>({ name: null, region: null, timezone: null });
  const [busy, setBusy] = useState<"save" | "logo" | "leave" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [timezoneError, setTimezoneError] = useState<string>();
  const key = "adaura-settings:" + user?.id + ":" + organization?.id;
  const raw = useLocalValue(key);
  const defaults = { email:"", phone:"", website:"", country:"", currency:"PKR", week:"Monday", approvals:true, performance:true, billing:false };
  let saved = defaults;
  try { saved = { ...defaults, ...JSON.parse(raw || "{}") }; } catch { /* Keep defaults. */ }
  const [patch, setPatch] = useState<Partial<typeof defaults>>({});
  const local = { ...saved, ...patch };
  const [transfer, setTransfer] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Edits belong to the business they were typed for: switching business drops them.
  useBusinessChange(() => {
    setPatch({});
    setDraft({ name: null, region: null, timezone: null });
    setMessage(null);
    setTimezoneError(undefined);
    setLeaving(false);
  });

  if (!isLoaded || !organization) {
    return (
      <div role="status" className="grid gap-4">
        <span className="sr-only">Loading business details…</span>
        <Skeleton className="h-28 rounded-[20px]" />
        <Skeleton className="h-64 rounded-[20px]" />
      </div>
    );
  }

  const name = draft.name ?? organization.name;
  const region = draft.region ?? settings?.region ?? "PK";
  const timezone = draft.timezone ?? settings?.timezone ?? "";
  const nameChanged = name.trim() !== organization.name;
  const settingsChanged = Boolean(settings) && (region !== settings!.region || timezone.trim() !== settings!.timezone);
  const dirty = nameChanged || settingsChanged || JSON.stringify(local) !== JSON.stringify(saved);
  const countries = { ...regionNames, AE:"United Arab Emirates", GB:"United Kingdom", US:"United States" } as Record<string,string>;
  const country = local.country || region;
  const disabled = !canManage || !!busy;
  const isOwner = membership?.role === "org:owner" || membership?.role === "org:admin";

  const discard = () => {
    setPatch({});
    setDraft({ name: null, region: null, timezone: null });
    setMessage(null);
    setTimezoneError(undefined);
  };

  const save = async () => {
    setBusy("save");
    setMessage(null);
    setTimezoneError(undefined);
    try {
      if (nameChanged) await whileOnline(() => organization.update({ name: name.trim() }));
      if (settingsChanged) {
        const form = new FormData();
        form.set("region", region);
        form.set("timezone", timezone.trim());
        form.set("expected_revision", String(settings!.revision));
        const result = await saveBusinessSettings({ status: "idle" }, form);
        if (result.status === "error") {
          setTimezoneError(result.fieldErrors?.timezone);
          setMessage({ tone: "error", text: result.message ?? "The settings could not be saved." });
          return;
        }
      }
      if (!remember(key, JSON.stringify(local))) {
        setMessage({tone:"error", text:"Browser preferences could not be saved."});
        return;
      }
      setPatch({});
      setDraft({ name: null, region: null, timezone: null });
      setMessage({ tone: "success", text: "Business settings saved." });
      router.refresh();
    } catch {
      setMessage({ tone: "error", text: "That change could not be saved. Try again in a moment." });
    } finally {
      setBusy(null);
    }
  };

  const setLogo = async (file: File | null) => {
    setBusy("logo");
    setMessage(null);
    try {
      await whileOnline(() => organization.setLogo({ file }));
      setMessage({ tone: "success", text: file ? "Logo updated." : "Logo removed." });
      router.refresh();
    } catch {
      setMessage({ tone: "error", text: "The logo could not be changed. Try again in a moment." });
    } finally {
      setBusy(null);
    }
  };

  const submit = <button type="submit" form="business-profile" className="cm-primary" disabled={disabled || !dirty}>{busy === "save" ? "Saving..." : "Save changes"}</button>;
  const heading = (Icon: AppIcon, title: string) => <div className="bs-heading"><span className="bs-icon"><Icon size={19} /></span><h2>{title}</h2></div>;
  const contact = (field: "email" | "phone" | "website", label:string, type:string, hint:string) =>
    <label className="bs-field">{label}<input type={type} placeholder={hint} value={local[field]} disabled={disabled} onChange={e=>setPatch({...patch,[field]:e.target.value})}/></label>;
  return (
    <form id="business-profile" className="bs-form" onSubmit={e=>{e.preventDefault(); if (!disabled && dirty && name.trim()) void save();}}>
      {actions && createPortal(<div className="bs-actions">
        <p role="status">{!canManage ? "View only" : dirty ? "Unsaved changes" : "Saved"}</p>
        {dirty && <button type="button" className="cm-link" disabled={!!busy} onClick={discard}>Discard</button>}
        {canManage && submit}
      </div>,actions)}
      {message && <FormMessage tone={message.tone} role={message.tone==="error"?"alert":"status"}>{message.text}</FormMessage>}
      {!settings && <p role="alert">Regional settings are unavailable. Reload to try again.</p>}
      <section className="bs-hero">
        <div className="bs-brand">
          <div className="bs-logo">{organization.hasImage ? <Image unoptimized width={104} height={104} className="bs-img" src={organization.imageUrl} alt="" /> : name.trim().charAt(0).toUpperCase()}</div>
          <div className="bs-copy"><small>Business profile</small><strong>{name.trim() || "Your business"}</strong><strong>{local.email || "No contact email"}</strong></div>
        </div>
        <div className="bs-pills">{[countries[country], local.currency, timezone].map((x,i)=><strong key={i}>{x}</strong>)}</div>
        {canManage && <div className="bs-tools">
          <input ref={fileRef} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0]; if(file) void setLogo(file); e.target.value="";}}/>
          <button type="button" className="bs-btn" disabled={disabled} onClick={()=>fileRef.current?.click()}>{organization.hasImage?"Change logo":"Upload logo"}</button>
          {organization.hasImage && <button type="button" className="cm-link" disabled={disabled} onClick={()=>void setLogo(null)}>Remove</button>}
        </div>}
      </section>
      <div className="bs-grid">
        <section className="bs-card">{heading(ContactIcon,"Contact details")}
          <div className="bs-fields">
            <label className="bs-field">Business name<input required pattern=".*\S.*" maxLength={256} disabled={disabled} value={name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
            {contact("email","Business email","email","hello@example.com")}
            {contact("phone","Phone number","tel","+92 300 0000000")}
            {contact("website","Website","url","https://example.com")}
          </div><p>Your business name also appears in the sidebar and brand profile.</p>
        </section>
        <section className="bs-card">{heading(RegionalIcon,"Regional preferences")}
          <div className="bs-fields">
            <label className="bs-field">Country<select disabled={disabled || !settings} value={country} onChange={e=>{
              const code=e.target.value, supported=Object.hasOwn(regionNames,code);
              setPatch({...patch,country:supported?"":code});setDraft({...draft,region:supported?code:null});
            }}>{Object.entries(countries).map(([code,label])=><option value={code} key={code}>{label}</option>)}</select></label>
            <label className="bs-field">Currency<select value={local.currency} disabled={disabled} onChange={e=>setPatch({...patch,currency:e.target.value})}>{["PKR","INR","BDT","AED","GBP","USD","EUR"].map(v=><option key={v}>{v}</option>)}</select></label>
            <label className="bs-field">Time zone<select disabled={disabled || !settings} value={timezone} onChange={e=>setDraft({...draft,timezone:e.target.value})}>{Array.from(new Set([settings?.timezone ?? "", "Asia/Karachi","Asia/Kolkata","Asia/Dhaka","Asia/Dubai","Europe/London","America/New_York","UTC",...timezones])).map(v=><option key={v}>{v}</option>)}</select>{timezoneError}</label>
            <label className="bs-field">Week starts on<select value={local.week} disabled={disabled} onChange={e=>setPatch({...patch,week:e.target.value})}>{["Monday","Sunday","Saturday"].map(v=><option key={v}>{v}</option>)}</select></label>
          </div><p>These preferences don’t change campaign budgets or posting times.</p>
        </section>
      </div>
      <section className="bs-card">{heading(AlertsIcon,"Email notifications")}
        <div>{([["approvals","Approvals","Plans, creative reviews and publishing requests"],["performance","Performance","Campaign results and drops in clicks"],["billing","Accounts and billing","Expired connections and payment updates"]] as const).map(([id,title,info])=>
          <label className="bs-pref" key={id}><span className="bs-copy"><strong>{title}</strong><span className="text-[13px] text-muted-foreground">{info}</span></span><input type="checkbox" role="switch" aria-label={title} checked={local[id]} disabled={disabled} onChange={e=>setPatch({...patch,[id]:e.target.checked})}/></label>)}</div>
      </section>
      <section className="bs-card">{heading(AccessIcon,"Workspace access")}
        <div className="bs-row"><div className="bs-copy"><strong>{owners.join(", ") || "Unavailable"}</strong><p>Business owner</p></div>
          <div className="bs-tools"><Link href="/organization?tab=team" className="cm-link">Manage team →</Link>
            {canManage && <button type="button" className="bs-btn" onClick={()=>setTransfer(true)}>Transfer ownership</button>}
            <button className="bs-btn" type="button" onClick={()=>isOwner || canManage ? setMessage({tone:"error",text:"Assign another owner and change your role before leaving."}):setLeaving(true)}>Leave business</button>
          </div>
        </div>
      </section>
      <footer className="bs-footer"><p>Contact, currency, week start, extra countries and email preferences stay in this browser. No emails are sent.</p>{canManage && submit}</footer>
      <Dialog open={transfer} onOpenChange={setTransfer}><DialogContent><DialogHeader><DialogTitle>Transfer ownership</DialogTitle><DialogDescription>{teammates.length ? "Preview only. Choose a teammate to see the proposed owner. Access will stay unchanged." : "Invite a teammate before transferring ownership."}</DialogDescription></DialogHeader>
        {!!teammates.length && <label className="bs-field">New owner<select>{teammates.map((v,i)=><option key={i}>{v}</option>)}</select></label>}
        <DialogFooter><Button type="button" onClick={()=>setTransfer(false)}>Close</Button></DialogFooter>
      </DialogContent></Dialog>
      <Dialog open={leaving} onOpenChange={setLeaving}>
        <DialogContent className="rounded-3xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">Leave {organization.name}?</DialogTitle>
            <DialogDescription>You will no longer see its campaigns or results. Approvals you made stay on record. An Owner can invite you again.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setLeaving(false)}>
              Stay
            </Button>
            <Button
              variant="destructive"
              loading={busy === "leave"}
              loadingText="Leaving…"
              onClick={async () => {
                setBusy("leave");
                try {
                  // Leaving is the member's own action; removing someone else needs an Owner.
                  await whileOnline(async () => user?.leaveOrganization(organization.id));
                  router.push("/select-business");
                } catch {
                  setMessage({ tone: "error", text: "You could not leave this business right now." });
                  setLeaving(false);
                } finally {
                  setBusy(null);
                }
              }}
            >
              <LogOut />
              Leave business
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
