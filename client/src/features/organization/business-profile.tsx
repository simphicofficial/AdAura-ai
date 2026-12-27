"use client";

import { useOrganization, useUser } from "@clerk/nextjs";
import { Copy, ImageUp, LogOut, Trash2, UserRoundX } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { FormField } from "@/components/app/form";
import { FormMessage } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { BusinessIcon, CheckIcon, OccasionIcon, ShieldIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { saveBusinessSettings } from "@/features/occasions/actions";
import { regionNames } from "@/features/occasions/month";
import type { components } from "@/server/api-schema";
import { BusinessMark } from "./business-switcher";
import { whileOnline } from "./while-online";

export type BusinessSettings = components["schemas"]["BusinessSettingsOut"];
type Message = { tone: "success" | "error"; text: string };

const timezones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];

/**
 * The business's own details. Name and logo belong to Clerk's organization; region and time zone to
 * /v1/business. One "Save changes" covers the fields that were edited.
 */
export function BusinessProfile({ settings, canManage, owners }: { settings: BusinessSettings | null; canManage: boolean; owners: string[] }) {
  const { organization, membership, isLoaded } = useOrganization();
  const { user } = useUser();
  const router = useRouter();
  // null means "not edited": the field follows what is saved.
  const [draft, setDraft] = useState<{ name: string | null; region: string | null; timezone: string | null }>({ name: null, region: null, timezone: null });
  const [busy, setBusy] = useState<"save" | "logo" | "leave" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [timezoneError, setTimezoneError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Edits belong to the business they were typed for: switching business drops them.
  const [editing, setEditing] = useState(organization?.id);
  if (organization && organization.id !== editing) {
    setEditing(organization.id);
    setDraft({ name: null, region: null, timezone: null });
    setMessage(null);
    setTimezoneError(undefined);
    setLeaving(false);
  }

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
  const dirty = nameChanged || settingsChanged;
  const isOwner = membership?.role === "org:owner" || membership?.role === "org:admin";

  const discard = () => {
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

  return (
    <form
      className="@container grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div aria-live="polite" className="grid gap-3 empty:hidden">
        {message && (
          <FormMessage tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>
            {message.text}
          </FormMessage>
        )}
        {!canManage && (
          <FormMessage tone="info" role="note">
            View only. An Owner can change the business settings.
          </FormMessage>
        )}
      </div>

      <section aria-label="Business profile" className="flex flex-wrap items-center gap-4 rounded-[20px] border border-border bg-card p-5 shadow-card">
        <BusinessMark name={organization.name} imageUrl={organization.imageUrl} className="size-16 rounded-2xl text-2xl" />
        <div className="grid min-w-[12rem] flex-1 gap-1">
          <p className="text-xs text-muted-foreground">Business profile</p>
          <p className="text-lg font-semibold break-words">{organization.name}</p>
          {settings && (
            <p className="text-sm text-muted-foreground">
              {regionNames[settings.region] ?? settings.region} · {settings.timezone}
            </p>
          )}
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" className="rounded-full" loading={busy === "logo"} loadingText="Uploading…" onClick={() => fileRef.current?.click()}>
              <ImageUp />
              {organization.hasImage ? "Replace logo" : "Upload logo"}
            </Button>
            {organization.hasImage && (
              <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => void setLogo(null)}>
                <Trash2 />
                Remove
              </Button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void setLogo(file);
              }}
            />
          </div>
        )}
      </section>

      <div className="grid items-start gap-4 @3xl:grid-cols-2">
        <Card icon={<IconTile icon={BusinessIcon} tone="brief" />} title="Business details" id="details-title">
          <FormField label="Business name" htmlFor="org-name" required hint="Also shown in the sidebar and in invitations to your team.">
            <Input id="org-name" value={name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} minLength={2} maxLength={80} required disabled={!canManage} autoComplete="organization" />
          </FormField>
        </Card>

        <Card icon={<IconTile icon={OccasionIcon} tone="brief" />} title="Regional preferences" id="region-title">
          {settings ? (
            <>
              <FormField label="Business region" htmlFor="settings-region">
                <NativeSelect id="settings-region" value={region} disabled={!canManage} onChange={(event) => setDraft({ ...draft, region: event.target.value })}>
                  {Object.entries(regionNames).map(([code, label]) => (
                    <NativeSelectOption key={code} value={code}>
                      {label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label="Time zone" htmlFor="settings-timezone" error={timezoneError} errorId="settings-timezone-error">
                <Input
                  id="settings-timezone"
                  list="timezones"
                  value={timezone}
                  disabled={!canManage}
                  required
                  aria-invalid={timezoneError ? true : undefined}
                  aria-describedby={timezoneError ? "settings-timezone-error" : undefined}
                  onChange={(event) => setDraft({ ...draft, timezone: event.target.value })}
                />
              </FormField>
              <datalist id="timezones">
                {timezones.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
              <p className="text-xs text-muted-foreground">These decide which occasions appear and what day it is. Campaign budgets and posting times stay unchanged.</p>
            </>
          ) : (
            <FormMessage tone="error" role="alert">
              The region and time zone are not available right now. Reload to try again.
            </FormMessage>
          )}
        </Card>
      </div>

      {canManage && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {dirty && (
            <Button type="button" variant="ghost" onClick={discard} disabled={busy !== null}>
              Discard
            </Button>
          )}
          <Button type="submit" size="lg" className="rounded-full" loading={busy === "save"} loadingText="Saving…" disabled={!dirty || name.trim().length < 2}>
            Save changes
          </Button>
        </div>
      )}

      <Card icon={<IconTile icon={ShieldIcon} tone="brief" />} title="Workspace access" id="access-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">{owners.join(", ") || "Owner"}</p>
            <p className="text-sm text-muted-foreground">{owners.length > 1 ? "Business owners" : "Business owner"}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/organization?tab=members" className="text-sm font-medium text-rusty-spice hover:underline">
              Manage team →
            </Link>
            {!isOwner && (
              <Button type="button" variant="outline" className="rounded-full text-danger" onClick={() => setLeaving(true)}>
                <UserRoundX />
                Leave {organization.name}
              </Button>
            )}
          </div>
        </div>
        {isOwner && <p className="text-xs text-muted-foreground">An Owner can’t leave. Make another member Owner in Team, then change your own role.</p>}
        <div className="flex items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
          <span>Business ID, to quote to support:</span>
          <code className="min-w-0 truncate font-mono">{organization.id}</code>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={copied ? "Copied" : "Copy business ID"}
            onClick={async () => {
              await navigator.clipboard.writeText(organization.id);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <CheckIcon className="size-4" /> : <Copy className="size-4" />}
          </Button>
        </div>
      </Card>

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

function Card({ icon, title, id, children }: { icon: ReactNode; title: string; id: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid content-start gap-4 rounded-[20px] border border-border bg-card p-5 shadow-card">
      <div className="flex items-center gap-3">
        {icon}
        <h2 id={id} className="text-lg font-semibold tracking-tight">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}
